// Calls to Stripe's API, shared by donations (lib/donations.js) and the email reminder subscription
// (lib/email-subscription.js). Stripe hosts every payment page, so card details never reach this site.
//
// Env: STRIPE_SECRET_KEY (sk_test_… / rk_test_… take test cards only; sk_live_… / rk_live_… real ones).
const API = "https://api.stripe.com/v1/";
const VERSION = "2025-03-31.basil"; // pinned, so changing the account's default can't change the replies

const key = () => process.env.STRIPE_SECRET_KEY;
export const configured = () => Boolean(key());
export const testMode = () => /^(sk|rk)_test_/.test(key() || "");

// stripe("subscriptions/sub_1")                 GET
// stripe("subscriptions/sub_1", { a: "b" })     POST, with Stripe's flat names ("items[0][price]")
// Throws an Error with Stripe's `code` and `param` when it refuses, or without them if it can't be reached.
export async function stripe(path, params, method = params ? "POST" : "GET") {
  const res = await fetch(API + path, {
    method,
    headers: { authorization: `Bearer ${key()}`, "stripe-version": VERSION },
    body: params && new URLSearchParams(params),
    signal: AbortSignal.timeout(10_000),
  });
  const data = await res.json();
  if (!res.ok) {
    const e = data?.error ?? {};
    throw Object.assign(new Error(e.message || `HTTP ${res.status}`), { code: e.code, param: e.param });
  }
  return data;
}
