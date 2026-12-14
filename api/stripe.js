// Stripe's webhook: tells us when a subscription renews, fails to renew, is canceled or ends
// (lib/email-subscription.js). Register it with `npm run stripe:webhook`. Called by Stripe, not the
// browser, so it checks a signature instead of using `handler`.
import { verifyStripeWebhook } from "../lib/webhooks.js";
import { handleEvent } from "../lib/email-subscription.js";
import { beat } from "../lib/heartbeat.js";

export default {
  async fetch(request) {
    if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
    const raw = await request.text();
    if (!verifyStripeWebhook(request.headers, raw, process.env.STRIPE_WEBHOOK_SECRET)) {
      return new Response("Invalid signature", { status: 401 });
    }
    try {
      await handleEvent(JSON.parse(raw));
    } catch (e) {
      console.error(e);
      return new Response("Try again later", { status: 500 }); // Stripe retries for up to three days
    }
    await beat("stripe_webhook", {});
    return new Response("ok");
  },
};
