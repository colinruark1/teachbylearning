// The monthly subscription that email reminders need: subscribing, canceling, failed payments, Stripe's
// webhook, and the admin's price and subscriber list. Stripe is tests/fake-stripe.js.
import { createHmac } from "node:crypto";
import { test, expect, signUp } from "./fixtures.js";
import { BASE_URL } from "./env.js";
import { pool } from "../lib/db.js";
import { localNow } from "../lib/habits.js";
import { unsubscribeUrl } from "../lib/email-layout.js";

const TZ = "America/New_York";
const SETTINGS = "/stream-platform/settings.html";
const post = (page, path, data = {}) => page.request.post(path, { data, headers: { origin: BASE_URL } });
const stripe = async (page, action, data) => (await post(page, `/__stripe/${action}`, data)).json();
const tick = (page) => page.request.post("/api/reminders", { headers: { authorization: "Bearer only-for-tests" } }).then((r) => r.json());
// Runs the scheduler; true if this member was sent their reminder.
const reminded = async (page, user) => {
  await tick(page);
  return (await pool.query("select last_reminded_on from habit_commitment where user_id = $1", [user])).rows[0].last_reminded_on !== null;
};
const row = async (user) => (await pool.query("select * from email_subscription where user_id = $1", [user])).rows[0];
const button = (page, name) => page.locator("#email-reminders").getByRole("button", { name });

// The database can outlive this run, and email-reminders.spec.js counts every reminder sent.
const members = [];
test.afterAll(() => pool.query("delete from email_reminder where user_id = any($1)", [members]));

// Signed in, confirmed, with a commitment that starts now and its email reminder ticked, but not paying.
async function member(page) {
  const { email } = await signUp(page);
  const { rows: [{ id }] } = await pool.query(`update "user" set "emailVerified" = true, "onboardedAt" = now() where email = $1 returning id`, [email]);
  const { minutes } = localNow(TZ);
  const time = `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  const res = await post(page, "/api/me/onboarding", { commitments: [{ habit: "poetry", statement: "I will write.", days: [0, 1, 2, 3, 4, 5, 6], time, timezone: TZ, remindBefore: 0 }] });
  expect(res.ok(), await res.text()).toBe(true);
  members.push(id);
  expect((await post(page, "/api/me/email", { commitments: true, challenges: [], challengeTime: "09:00", timezone: TZ })).ok()).toBe(true);
  return { id, email };
}

async function subscribed(page) {
  const m = await member(page);
  await tick(page);
  expect((await post(page, "/api/me/email/subscribe")).ok()).toBe(true);
  await stripe(page, "pay", { user: m.id });
  expect((await post(page, "/api/me/email/subscribed")).ok()).toBe(true);
  return m;
}

test.describe.configure({ mode: "serial" }); // the price and fake outages cover everyone

test("reminders need a subscription, and canceling takes one click", async ({ page }) => {
  const { id } = await member(page);

  await test.step("nothing is sent before paying", async () => {
    expect(await reminded(page, id)).toBe(false);
  });

  await test.step("subscribing goes through Stripe and back", async () => {
    await page.goto(SETTINGS);
    if (process.env.SHOTS) await page.locator('#email-reminders').screenshot({ path: `${process.env.SHOTS}/unpaid.png` });
    await expect(page.getByText("They start when you subscribe.")).toBeVisible();
    await button(page, "Subscribe for $1/month").click();
    await page.waitForURL(/checkout\.stripe\.com/);
    const { sessions: [s] } = await stripe(page, "pay", { user: id });
    expect(s.form).toMatchObject({ mode: "subscription", "line_items[0][price_data][unit_amount]": "100", "line_items[0][price_data][recurring][interval]": "month" });
    await page.goto(s.form.success_url);
    await expect(page.locator("#toast")).toContainText("You're subscribed.");
    await expect(page.getByText("$1 a month.")).toBeVisible();
    expect(await reminded(page, id)).toBe(true);
  });

  await test.step("one click cancels, and one click undoes it", async () => {
    await button(page, "Cancel subscription").click();
    await expect(page.getByText("You won't be charged again.")).toBeVisible();
    if (process.env.SHOTS) await page.locator('#email-reminders').screenshot({ path: `${process.env.SHOTS}/ending.png` });
    expect((await stripe(page, "state", { user: id })).subs[0]).toMatchObject({ status: "active", cancel_at_period_end: true });
    await button(page, "Keep my subscription").click();
    await expect(page.getByText(/Renews /)).toBeVisible();
    expect((await stripe(page, "state", { user: id })).subs[0].cancel_at_period_end).toBe(false);
  });
});

test("clicking twice can't start two subscriptions", async ({ page }) => {
  const { id } = await member(page);
  await tick(page);
  const replies = await Promise.all([1, 2, 3].map(() => post(page, "/api/me/email/subscribe").then((r) => r.json())));
  expect(new Set(replies.map((r) => r.url)).size).toBe(1);
  // Paid, but closed the tab before coming back: asking again finds the payment instead of charging twice.
  await stripe(page, "pay", { user: id });
  expect((await (await post(page, "/api/me/email/subscribe")).json()).subscription.paid).toBe(true);
  expect((await post(page, "/api/me/email/subscribe")).status()).toBe(400);
  expect((await stripe(page, "state", { user: id })).sessions).toHaveLength(1);
});

test("unsubscribing from an email also stops the payments, even if Stripe is down", async ({ page }) => {
  const { id } = await subscribed(page);
  await stripe(page, "down", { down: true });
  try {
    expect((await page.request.post(unsubscribeUrl(id))).ok()).toBe(true);
  } finally {
    await stripe(page, "down", { down: false });
  }
  expect((await stripe(page, "state", { user: id })).subs[0].cancel_at_period_end).toBe(false);
  await page.goto(SETTINGS);
  await expect(page.getByText("You won't be charged again.")).toBeVisible();
  await tick(page); // the scheduler passes it on
  expect((await stripe(page, "state", { user: id })).subs[0].cancel_at_period_end).toBe(true);
  expect(await row(id)).toMatchObject({ ending: true, cancel_requested_at: null });
});

test("Stripe's webhook pauses reminders when a payment fails", async ({ page }) => {
  const { id } = await subscribed(page);
  const { subs: [sub] } = await stripe(page, "set", { user: id, status: "past_due" });
  const raw = JSON.stringify({ type: "customer.subscription.updated", livemode: false, data: { object: sub } });
  const t = Math.floor(Date.now() / 1000);
  const send = (secret, at = t) => page.request.post("/api/stripe", {
    data: raw, headers: { "content-type": "application/json", "stripe-signature": `t=${at},v1=${createHmac("sha256", secret).update(`${at}.${raw}`).digest("hex")}` },
  });
  expect((await send("whsec_wrong")).status()).toBe(401);
  expect((await send(process.env.STRIPE_WEBHOOK_SECRET, t - 900)).status()).toBe(401);
  expect((await row(id)).status).toBe("active");
  expect((await send(process.env.STRIPE_WEBHOOK_SECRET)).status()).toBe(200);
  expect((await row(id)).status).toBe("past_due");
  expect(await reminded(page, id)).toBe(false);

  await page.goto(SETTINGS);
  await expect(page.getByText("Your last payment didn't go through,")).toBeVisible();
  await expect(button(page, "Pay now")).toBeVisible();
  await button(page, "Cancel subscription").click();
  await expect(button(page, "Subscribe for $1/month")).toBeVisible();
  expect((await stripe(page, "state", { user: id })).subs[0].status).toBe("canceled"); // so the card isn't retried
});

test("the scheduler notices an ended subscription without the webhook", async ({ page }) => {
  const { id } = await subscribed(page);
  await stripe(page, "set", { user: id, status: "canceled" });
  await pool.query("update email_subscription set period_end = now() - interval '1 minute' where user_id = $1", [id]);
  expect(await reminded(page, id)).toBe(false);
  expect((await row(id)).status).toBe("canceled");
});

test("admins set the price and see who pays", async ({ page }) => {
  const { id, email } = await subscribed(page);
  expect((await page.request.get("/api/admin/subscriptions")).status()).toBe(403);
  expect((await post(page, "/api/admin/subscriptions/price", { amount: 2 })).status()).toBe(403);

  // Admins need two-factor; the session reads it from the account.
  await pool.query(`update "user" set "twoFactorEnabled" = true, email = $2 where id = $1`, [id, process.env.ADMIN_EMAILS]);
  try {
    await page.goto("/stream-platform/admin.html");
    const subscriber = page.locator("#subRows tr", { hasText: process.env.ADMIN_EMAILS });
    await expect(subscriber).toContainText("$1.00/month");
    await expect(subscriber).toContainText("Paying");
    const price = page.getByLabel("Monthly price (US dollars)");
    await expect(price).toHaveValue("1.00");
    await price.fill("2.50");
    await page.getByRole("button", { name: "Save price" }).click();
    await expect(page.locator("#toast")).toContainText("New subscribers will pay $2.50 a month.");
    await expect(subscriber).toContainText("$1.00/month");
    expect((await post(page, "/api/admin/subscriptions/price", { amount: 0.1 })).status()).toBe(400);
    if (process.env.SHOTS) await page.locator("section", { has: page.locator("#subsTitle") }).screenshot({ path: `${process.env.SHOTS}/admin.png` });

    await page.context().clearCookies();
    await member(page);
    await page.goto(SETTINGS);
    await expect(button(page, "Subscribe for $2.50/month")).toBeVisible();
  } finally {
    await pool.query("delete from app_setting where key = 'email_reminders_cents'");
    await pool.query(`update "user" set email = $2, "twoFactorEnabled" = false where id = $1`, [id, email]);
  }
});
