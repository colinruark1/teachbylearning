// The monthly subscription that email reminders need. Tables: email_subscription, app_setting
// (lib/schema.sql). Members see it in the email reminders box (stream-platform/email-reminders.js);
// admins set the price and see who pays on the dashboard (api/admin.js).
//
//   subscribe → Stripe Checkout → back to Settings, which calls refreshFromCheckout → paid
//   cancel    → paid until the end of the month, then Stripe ends it. resume undoes that.
//
// Stripe is the record and email_subscription a copy. Every change is copied by re-reading the
// subscription from Stripe, never from the contents of an event, so late or repeated events are
// harmless. What triggers a copy: coming back from Checkout, Stripe's webhook (api/stripe.js), and
// the reminder scheduler (checkSubscriptions), which catches anything the webhook missed.
//
// Price: each subscription keeps the amount it started with. A new price is for new subscribers only.
import { pool, baseURL } from "./db.js";
import { HttpError, bad } from "./http.js";
import { configured, testMode, stripe } from "./stripe.js";

const PRODUCT = "email_reminders"; // our own id for it in Stripe, created on first use
const PRICE_KEY = "email_reminders_cents";
const DEFAULT_CENTS = 100;
const MIN = 0.5, MAX = 100; // US dollars; Stripe's smallest charge is $0.50
const SETTINGS = `${baseURL}/stream-platform/settings.html`;

const live = () => !testMode();
const ENDED = ["canceled", "incomplete_expired"];
const isPaid = (status) => status === "active" || status === "trialing";

// Who gets reminder emails, for queries on email_reminder `e`. The three days are slack for a renewal
// we haven't heard about yet; after that, no news from Stripe means no more emails.
export const paidSql = () => `exists (select 1 from email_subscription s where s.user_id = e.user_id
  and s.livemode = ${live()} and s.status in ('active', 'trialing') and s.period_end > now() - interval '3 days')`;

const failed = (doing) => (e) => {
  if (e instanceof HttpError) throw e;
  console.error("stripe:", e.message);
  throw new HttpError(502, `We couldn't ${doing}. Please try again.`);
};

/* ---------- Price ---------- */

export async function priceCents() {
  const { rows: [r] } = await pool.query("select value from app_setting where key = $1", [PRICE_KEY]);
  return r?.value ?? DEFAULT_CENTS;
}

export async function setPrice(amount) {
  const cents = typeof amount === "number" ? Math.round(amount * 100) : NaN;
  if (!(cents >= MIN * 100 && cents <= MAX * 100)) bad(`Enter an amount from $${MIN.toFixed(2)} to $${MAX}.`);
  await pool.query(
    `insert into app_setting (key, value) values ($1, $2)
     on conflict (key) do update set value = excluded.value, updated_at = now()`, [PRICE_KEY, JSON.stringify(cents)]);
  return cents;
}

/* ---------- Status ---------- */

const load = async (userId) => (await pool.query(
  "select * from email_subscription where user_id = $1 and livemode = $2", [userId, live()])).rows[0];

// state: "none" | "active" | "ending" (canceled, still paid up) | "unpaid" (a renewal payment failed)
export async function subscriptionStatus(userId) {
  const [price, r] = await Promise.all([priceCents(), load(userId)]);
  const current = r?.subscription_id && !ENDED.includes(r.status);
  const ending = Boolean(r?.ending || r?.cancel_requested_at);
  const state = !current ? "none" : isPaid(r.status) ? (ending ? "ending" : "active") : ending ? "none" : "unpaid";
  return {
    available: configured(), testMode: configured() && testMode(), price, state,
    paid: state === "active" || state === "ending",
    cents: current ? r.cents : null, periodEnd: current ? r.period_end : null,
  };
}

/* ---------- Copying from Stripe ---------- */

async function copy(sub) {
  const userId = sub.metadata?.user_id;
  if (!userId || sub.livemode !== live()) return; // another product on the same Stripe account
  const item = sub.items.data[0];
  const ending = Boolean(sub.cancel_at_period_end || sub.cancel_at);
  // A late event about an old subscription must not replace a newer one. Selecting from "user"
  // skips accounts that have been deleted.
  await pool.query(
    `insert into email_subscription as s (user_id, livemode, customer_id, subscription_id, status, cents, period_end, ending, started_at)
     select id, $2, $3, $4, $5, $6, to_timestamp($7), $8, to_timestamp($9) from "user" where id = $1
     on conflict (user_id, livemode) do update set customer_id = excluded.customer_id, subscription_id = excluded.subscription_id,
       status = excluded.status, cents = excluded.cents, period_end = excluded.period_end, ending = excluded.ending,
       started_at = excluded.started_at, updated_at = now(),
       cancel_requested_at = case when excluded.ending or excluded.status = any($10) or s.subscription_id is distinct from excluded.subscription_id
                                  then null else s.cancel_requested_at end
     where s.subscription_id is null or s.subscription_id = excluded.subscription_id or s.started_at <= excluded.started_at`,
    [userId, live(), sub.customer, sub.id, sub.status, item.price.unit_amount * item.quantity,
      item.current_period_end, ending, sub.start_date, ENDED]);
}

const sync = async (id) => copy(await stripe(`subscriptions/${encodeURIComponent(id)}`));

// A webhook event (api/stripe.js).
export async function handleEvent(event) {
  if (event.type?.startsWith("customer.subscription.") && event.livemode === live() && event.data.object.metadata?.user_id) {
    await sync(event.data.object.id);
  }
}

// Run by the scheduler before it sends. Re-reads subscriptions whose month is over, whose payment
// failed, or whose cancellation didn't reach Stripe; each at most once an hour.
export async function checkSubscriptions() {
  if (!configured()) return;
  const { rows } = await pool.query(
    `update email_subscription set checked_at = now() where (user_id, livemode) in (
       select user_id, livemode from email_subscription
       where livemode = $1 and subscription_id is not null and status <> all($2)
         and (checked_at is null or checked_at < now() - interval '1 hour')
         and (period_end < now() or status not in ('active', 'trialing') or cancel_requested_at is not null)
       order by checked_at nulls first limit 20)
     returning *`, [live(), ENDED]);
  await Promise.all(rows.map((r) => (r.cancel_requested_at ? cancelInStripe(r) : sync(r.subscription_id))
    .catch((e) => console.error("stripe:", e.message))));
}

/* ---------- Subscribing ---------- */

let product; // created once per server instance; Stripe says so if it already exists
const ensureProduct = () => (product ??= stripe("products", { id: PRODUCT, name: "Email reminders (WhatIfThatsThePoint.com)" })
  .catch((e) => { if (e.code !== "resource_already_exists") { product = null; throw e; } }));

// → { url } of the Stripe page to send them to, or {} if it turns out they've already paid.
export async function startSubscription(user) {
  if (!configured()) throw new HttpError(503, "Subscriptions aren't open yet. Please check back soon.");
  const cents = await priceCents();
  const db = await pool.connect();
  try {
    // The row lock makes a double click, or a second tab, wait and then get the same page: nobody
    // can end up with two subscriptions.
    await db.query("begin");
    await db.query("insert into email_subscription (user_id, livemode) values ($1, $2) on conflict do nothing", [user.id, live()]);
    const { rows: [r] } = await db.query(
      "select * from email_subscription where user_id = $1 and livemode = $2 for update", [user.id, live()]);
    if (r.subscription_id && !ENDED.includes(r.status)) bad("You already have a subscription. Reload the page to see it.");

    if (r.checkout_id) {
      const last = await stripe(`checkout/sessions/${r.checkout_id}`);
      if (last.status === "complete" && last.subscription !== r.subscription_id) {
        await db.query("commit");
        await sync(last.subscription);
        return {};
      }
      if (last.status === "open" && last.amount_total === cents) {
        await db.query("commit");
        return { url: last.url };
      }
      if (last.status === "open") await stripe(`checkout/sessions/${r.checkout_id}/expire`, {});
    }

    await ensureProduct();
    const form = {
      mode: "subscription",
      "line_items[0][quantity]": "1",
      "line_items[0][price_data][currency]": "usd",
      "line_items[0][price_data][unit_amount]": String(cents),
      "line_items[0][price_data][recurring][interval]": "month",
      "line_items[0][price_data][product]": PRODUCT,
      "subscription_data[metadata][user_id]": user.id,
      "custom_text[submit][message]": "Renews every month until you cancel. Cancel any time with one click in Settings, or from the link in any reminder email.",
      success_url: `${SETTINGS}?subscribed=1`,
      cancel_url: `${SETTINGS}#email-reminders`,
    };
    const open = (who) => stripe("checkout/sessions", { ...form, ...who });
    const session = r.customer_id
      ? await open({ customer: r.customer_id }).catch((e) => {
        if (e.param !== "customer") throw e;
        return open({ customer_email: user.email }); // deleted in the Stripe dashboard
      })
      : await open({ customer_email: user.email });
    await db.query("update email_subscription set checkout_id = $3 where user_id = $1 and livemode = $2", [user.id, live(), session.id]);
    await db.query("commit");
    return { url: session.url };
  } catch (e) {
    await db.query("rollback").catch(() => {});
    return failed("open the payment page. You haven't been charged")(e);
  } finally {
    db.release();
  }
}

// Back from Checkout: don't wait for the webhook.
export async function refreshFromCheckout(userId) {
  const r = await load(userId);
  if (!configured() || !r?.checkout_id) return;
  const session = await stripe(`checkout/sessions/${r.checkout_id}`).catch(failed("check your payment"));
  if (session.subscription) await sync(session.subscription).catch(failed("check your payment"));
}

/* ---------- Canceling ---------- */

async function cancelInStripe(r) {
  const path = `subscriptions/${r.subscription_id}`;
  // Paid up: let them keep the month they paid for. Otherwise end it now, so Stripe stops retrying the card.
  const now = await stripe(path);
  await copy(ENDED.includes(now.status) ? now
    : isPaid(now.status) ? await stripe(path, { cancel_at_period_end: "true" })
    : await stripe(path, undefined, "DELETE"));
}

// Noted here first, so if Stripe is down the scheduler finishes the job (checkSubscriptions) and
// the member never has to cancel twice.
export async function cancelSubscription(userId) {
  const { rows: [r] } = await pool.query(
    `update email_subscription set cancel_requested_at = now(), checked_at = null
     where user_id = $1 and livemode = $2 and subscription_id is not null and status <> all($3) and not ending returning *`,
    [userId, live(), ENDED]);
  if (r) await cancelInStripe(r).catch((e) => console.error("stripe: cancel will be retried:", e.message));
}

export async function resumeSubscription(userId) {
  const r = await load(userId);
  if (!r?.subscription_id || ENDED.includes(r.status)) bad("That subscription has ended. You can subscribe again.");
  await pool.query("update email_subscription set cancel_requested_at = null where user_id = $1 and livemode = $2", [userId, live()]);
  const path = `subscriptions/${r.subscription_id}`;
  try {
    let sub = await stripe(path);
    if (sub.cancel_at_period_end) sub = await stripe(path, { cancel_at_period_end: "false" });
    else if (sub.cancel_at && !ENDED.includes(sub.status)) sub = await stripe(path, { cancel_at: "" });
    await copy(sub);
  } catch (e) {
    failed("restart your subscription")(e);
  }
}

// A renewal payment failed: Stripe's page for that invoice, where they can pay with any card.
export async function payInvoice(userId) {
  const r = await load(userId);
  if (!r?.subscription_id) bad("You don't have a subscription.");
  const sub = await stripe(`subscriptions/${r.subscription_id}?expand[]=latest_invoice`).catch(failed("open the payment page"));
  if (isPaid(sub.status) || ENDED.includes(sub.status)) { await copy(sub); return {}; }
  if (!sub.latest_invoice?.hosted_invoice_url) bad("There's nothing to pay right now. Cancel and subscribe again to start over.");
  return { url: sub.latest_invoice.hosted_invoice_url };
}

/* ---------- Admin dashboard ---------- */

export async function listSubscriptions() {
  const [price, { rows }] = await Promise.all([priceCents(), pool.query(
    `select u.id, u.name, u.email, s.status, s.cents, s.period_end as "periodEnd", s.started_at as "startedAt",
            (s.ending or s.cancel_requested_at is not null) as ending, s.customer_id as "customerId"
     from email_subscription s join "user" u on u.id = s.user_id
     where s.livemode = $1 and s.subscription_id is not null and s.status <> all($2)
     order by s.started_at desc`, [live(), ENDED])]);
  const dashboard = `https://dashboard.stripe.com/${testMode() ? "test/" : ""}customers/`;
  return {
    price, available: configured(), testMode: configured() && testMode(),
    subscribers: rows.map(({ customerId, ...r }) => ({ ...r, paid: isPaid(r.status), stripeUrl: dashboard + customerId })),
  };
}
