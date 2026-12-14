// A small stand-in for Stripe's API, loaded by tests/server.js. It answers the calls that
// lib/email-subscription.js makes, from memory, and rejects any it doesn't know. Tests drive it with
// POST /__stripe/<action>:
//   pay   { user }          finishes the user's open Checkout, as if they'd paid
//   set   { user, ...sub }  changes their subscription in Stripe, e.g. a failed renewal
//   down  { down }          makes every call fail
//   state { user }          → { sessions, subs } for that user
const products = new Set(), sessions = new Map(), subs = new Map();
let down = false, n = 0;

const reply = (data, status = 200) => Response.json(data, { status });
const refuse = (code, param) => reply({ error: { code, param, message: `fake Stripe: ${code}` } }, 400);
const userOf = (session) => session.form["subscription_data[metadata][user_id]"];
const monthFromNow = () => Math.floor(Date.now() / 1000) + 30 * 86400;

function call(method, path, form) {
  if (down) return reply({ error: { message: "fake Stripe is down" } }, 500);
  const [kind, id, action] = path.startsWith("checkout/") ? path.split("/").slice(1) : path.split("/");
  if (method === "POST" && path === "products") {
    if (products.has(form.id)) return refuse("resource_already_exists");
    products.add(form.id);
    return reply({ id: form.id });
  }
  if (method === "POST" && path === "checkout/sessions") {
    if (!products.has(form["line_items[0][price_data][product]"])) return refuse("resource_missing", "product");
    const s = { id: `cs_${++n}`, status: "open", subscription: null, form, amount_total: Number(form["line_items[0][price_data][unit_amount]"]) };
    s.url = `https://checkout.stripe.com/c/pay/${s.id}`;
    sessions.set(s.id, s);
    return reply(s);
  }
  const item = (kind === "sessions" ? sessions : kind === "subscriptions" ? subs : new Map()).get(id);
  if (!item) return refuse("resource_missing", "id");
  if (method === "POST" && action === "expire") item.status = "expired";
  else if (method === "POST" && kind === "subscriptions") item.cancel_at_period_end = form.cancel_at_period_end === "true";
  else if (method === "DELETE") item.status = "canceled";
  else if (method !== "GET") return refuse("unknown_call");
  return reply(item);
}

const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url instanceof Request ? url.url : url);
  if (u.origin !== "https://api.stripe.com") return realFetch(url, init);
  return call(init.method ?? "GET", u.pathname.replace("/v1/", ""), Object.fromEntries(init.body ?? []));
};

export function control(action, body) {
  const mine = [...sessions.values()].filter((s) => userOf(s) === body.user);
  const sub = [...subs.values()].filter((s) => s.metadata.user_id === body.user).at(-1);
  if (action === "down") down = body.down;
  if (action === "set") Object.assign(sub, body);
  if (action === "pay") {
    const s = mine.find((x) => x.status === "open");
    const id = `sub_${++n}`;
    subs.set(id, {
      id, livemode: false, status: "active", customer: `cus_${n}`, metadata: { user_id: body.user }, start_date: Math.floor(Date.now() / 1000),
      cancel_at_period_end: false, cancel_at: null, latest_invoice: { hosted_invoice_url: "https://invoice.stripe.com/i/1" },
      items: { data: [{ quantity: 1, price: { unit_amount: s.amount_total }, current_period_end: monthFromNow() }] },
    });
    Object.assign(s, { status: "complete", subscription: id, url: null });
  }
  return reply({ sessions: mine, subs: [...subs.values()].filter((s) => s.metadata.user_id === body.user) });
}
