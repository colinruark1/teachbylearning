// Registers the deployed /api/stripe webhook with Stripe, so renewals, failed payments and
// cancellations reach the site as they happen.
//
//   BETTER_AUTH_URL=https://your-app.vercel.app STRIPE_SECRET_KEY=sk_live_… npm run stripe:webhook
//
// Run it once per key (test and live are separate). A restricted key also needs Webhook Endpoints: Write.
try { process.loadEnvFile(".env.local"); } catch { /* use the existing environment */ }
const { configured, testMode, stripe } = await import("../lib/stripe.js");
const { baseURL } = await import("../lib/db.js");

if (!configured()) {
  console.error("Set STRIPE_SECRET_KEY first.");
  process.exit(1);
}
if (!baseURL?.startsWith("https://")) {
  console.error(`Stripe webhooks need a public https URL; BETTER_AUTH_URL is "${baseURL}".`);
  process.exit(1);
}

const url = `${baseURL}/api/stripe`;
try {
  const { data } = await stripe("webhook_endpoints?limit=100");
  const old = data.find((w) => w.url === url);
  if (old) {
    console.error(`${url} is already registered (${old.id}). Its secret is in the Stripe dashboard → Developers → Webhooks.`);
    process.exit(1);
  }
  const hook = await stripe("webhook_endpoints", {
    url,
    "enabled_events[0]": "customer.subscription.created",
    "enabled_events[1]": "customer.subscription.updated",
    "enabled_events[2]": "customer.subscription.deleted",
  });
  console.log(`Registered ${url} in ${testMode() ? "TEST" : "LIVE"} mode.`);
  console.log(`\nSet this in Vercel, then redeploy:\n\n  STRIPE_WEBHOOK_SECRET=${hook.secret}\n`);
} catch (e) {
  console.error(`Stripe refused: ${e.message}`);
  process.exit(1);
}
