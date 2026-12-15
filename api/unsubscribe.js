// Turns off all of a member's email reminders, and cancels their subscription to them, from the link in
// each one, without logging in.
//   GET  /api/unsubscribe?u=…&t=…   a page with a button (mail scanners open links, so opening it changes nothing)
//   POST /api/unsubscribe?u=…&t=…   unsubscribes; also called by Gmail's and others' own Unsubscribe button
// The link is signed (lib/email-layout.js). Called from outside the app, so it doesn't use `handler`.
import { validUnsubscribe } from "../lib/email-layout.js";
import { unsubscribe } from "../lib/email-reminders.js";

const page = (title, body, status = 200) => new Response(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${title} · WhatIfThatsThePoint.com</title>
<link rel="icon" type="image/png" href="/icons/favicon.png?v=2">
<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png?v=2">
<link rel="stylesheet" href="/stream-platform/palette.css">
<style>
  body { margin: 0; padding: 48px 16px; background: var(--bg); color: var(--text); font: 16px/1.5 Inter, system-ui, sans-serif; }
  main { max-width: 460px; margin: 0 auto; padding: 24px; background: var(--surface); border: 1px solid var(--border); border-radius: 8px; }
  h1 { margin: 0 0 8px; font-size: 22px; } a { color: var(--link); }
  button { padding: 12px 20px; border: 0; border-radius: 6px; background: var(--accent); color: var(--on-accent); font: inherit; font-weight: 700; cursor: pointer; }
</style></head><body><main><h1>${title}</h1>${body}</main></body></html>`,
{ status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" } });

const settings = `<a href="/stream-platform/settings.html#email-reminders">Settings</a>`;

export default {
  async fetch(request) {
    const q = new URL(request.url).searchParams;
    const userId = q.get("u");
    if (!validUnsubscribe(userId, q.get("t"))) {
      return page("That link doesn't work", `<p>It may have been cut short. You can turn email reminders off in ${settings}.</p>`, 400);
    }
    if (request.method === "GET" || request.method === "HEAD") {
      return page("Stop email reminders?", `<p>You won't get any more emails about your commitments or daily challenges, and your subscription won't renew.</p>
        <form method="post"><button>Unsubscribe and cancel</button></form><p>Want to keep some of them? Choose which in ${settings}.</p>`);
    }
    if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
    try {
      await unsubscribe(userId);
    } catch (e) {
      console.error(e);
      return page("Something went wrong", `<p>You may still be subscribed. Try again, or cancel in ${settings}.</p>`, 500);
    }
    return page("You're unsubscribed", `<p>We won't email you reminders anymore, and you won't be charged for them again. Changed your mind? You can turn them back on in ${settings}.</p>`);
  },
};
