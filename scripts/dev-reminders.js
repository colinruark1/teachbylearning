// Local stand-in for the reminder cron, for use alongside `vercel dev`: runs the reminder
// tick every minute. Set PHONE_PROVIDER=log and EMAIL_PROVIDER=log to print messages here
// instead of sending them.
// (Real providers deliver replies to a public https webhook, e.g. via a tunnel.)
//
//   npm run reminders:dev
try { process.loadEnvFile(".env.local"); } catch { /* use the existing environment */ }
const { phone, email } = await import("../lib/messaging/index.js");
const { runReminders } = await import("../lib/reminders.js");

const active = [phone, email].filter((c) => c.configured()).map((c) => c.id);
if (!active.length) {
  console.error("No phone or email provider is configured. Set PHONE_PROVIDER or EMAIL_PROVIDER (e.g. log) in .env.local first.");
  process.exit(1);
}
console.log(`Checking reminders every minute via ${active.join(" and ")}. Ctrl+C to stop.`);

const tick = async () => {
  try {
    const sent = await runReminders();
    if (sent.reminders || sent.followups || sent.challenges) console.log(new Date().toLocaleTimeString(), "sent", sent);
  } catch (e) { console.error("reminders:", e.message); }
};
tick();
setInterval(tick, 60_000);
