// Donations (donate.html): what people can support, and the Stripe Checkout page each one opens.
//
// Stripe hosts the payment page, so card details never reach this site, and Stripe keeps the
// records: nothing is stored in our database. Every payment carries metadata.donation = the
// id below, so the Stripe dashboard can be filtered or exported by what it was given for.
import { baseURL } from "./db.js";
import { HttpError, bad } from "./http.js";
import { configured, stripe } from "./stripe.js";

// id → the name shown on Stripe's page and receipt. The cards are in donate.html
// (data-donate="<id>"); keep the ids in sync.
export const DONATIONS = {
  streaming: "Live streaming",
  videos: "Video proof",
  reminders: "Phone reminders",
  "before-after": "Before & after check-ins",
  coaching: "Coaching",
  safety: "Safety tools",
  staff: "Support the staff",
};

// US dollars. Mirrored by the amount field in donate.js.
const MIN = 1, MAX = 5000;

// Creates a one-time Checkout session and returns the URL to send the donor to.
export async function startDonation(body) {
  const to = body?.to;
  if (typeof to !== "string" || !Object.hasOwn(DONATIONS, to)) bad("Pick something to support.");
  const cents = typeof body.amount === "number" ? Math.round(body.amount * 100) : NaN;
  if (!(cents >= MIN * 100 && cents <= MAX * 100)) bad(`Enter an amount from $${MIN} to $${MAX.toLocaleString("en-US")}.`);
  if (!configured()) throw new HttpError(503, "Donations aren't open yet. Please check back soon.");

  const name = `${DONATIONS[to]} (Teach by Learning)`;
  const form = {
    mode: "payment",
    submit_type: "donate",
    "line_items[0][quantity]": "1",
    "line_items[0][price_data][currency]": "usd",
    "line_items[0][price_data][unit_amount]": String(cents),
    "line_items[0][price_data][product_data][name]": name,
    "metadata[donation]": to,
    "payment_intent_data[metadata][donation]": to,
    "payment_intent_data[description]": `Donation: ${name}`,
    success_url: `${baseURL}/donate.html?thanks=${to}`,
    cancel_url: `${baseURL}/donate.html#${to}`,
  };
  try {
    const session = await stripe("checkout/sessions", form);
    return { url: session.url };
  } catch (e) {
    console.error("stripe:", e.message);
    throw new HttpError(502, "We couldn't open the payment page. You haven't been charged. Please try again.");
  }
}
