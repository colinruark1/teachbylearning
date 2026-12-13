// Donations (donate.html). Public: donors don't need an account.
//
//   POST /api/donate   { to, amount } → { url } of a Stripe Checkout page (lib/donations.js).
//                      `to` is an id in DONATIONS; `amount` is in US dollars.
import { HttpError, json, readBody, handler } from "../lib/http.js";
import { startDonation } from "../lib/donations.js";

export default handler("donate", async (request, path) => {
  if (path || request.method !== "POST") throw new HttpError(404, "Not found.");
  return json(await startDonation(await readBody(request)));
});
