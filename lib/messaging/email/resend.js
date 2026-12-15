// Email provider: Resend (https://resend.com/docs/api-reference/emails/send-email).
// Implements the email contract in lib/messaging/index.js.
//
// Env:
//   RESEND_API_KEY   re_… from resend.com/api-keys ("Sending access" is enough)
//   EMAIL_FROM       the sender, e.g. WhatIfThatsThePoint.com <reminders@yourdomain.com>. The domain must
//                    be verified at resend.com/domains. onboarding@resend.dev works for a quick
//                    test, but Resend only delivers it to the address you signed up to Resend with.
//
// Resend itself stops sending to addresses that bounced or reported spam (its suppression list).
export const id = "resend";
export const label = "email";

const API = "https://api.resend.com";
const env = (k) => (process.env[k] || "").trim();
const from = () => env("EMAIL_FROM");
const fromDomain = () => from().match(/@([^\s>]+)>?$/)?.[1]?.toLowerCase() ?? "";
const TRIES = 3;

export const configured = () => Boolean(env("RESEND_API_KEY") && from());

class ResendError extends Error {
  constructor(status, body) {
    super(`Resend API ${status}: ${body?.message ?? JSON.stringify(body)}`);
    this.status = status;
    this.code = body?.name;
  }
}

async function resend(path, { method = "GET", body, idempotencyKey } = {}) {
  const res = await fetch(API + path, {
    method,
    signal: AbortSignal.timeout(10_000),
    headers: {
      authorization: `Bearer ${env("RESEND_API_KEY")}`,
      "content-type": "application/json",
      "user-agent": "teachbylearning",
      ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
    },
    body: body && JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ResendError(res.status, data);
  return data;
}

// Rate limits, outages and timeouts are worth another try. Without an idempotency key a retry could
// send twice, so those emails get one try.
const retryable = (e) => !(e instanceof ResendError) || e.status === 429 || e.status >= 500;

export async function send({ to, subject, text, html, headers, idempotencyKey }) {
  for (let attempt = 1; ; attempt++) {
    try {
      await resend("/emails", { method: "POST", idempotencyKey, body: { from: from(), to: [to], subject, text, html, headers } });
      return "message";
    } catch (e) {
      if (!idempotencyKey || attempt === TRIES || !retryable(e)) throw e;
      await new Promise((r) => setTimeout(r, 500 * 2 ** (attempt - 1)));
    }
  }
}

export async function health() {
  const check = (status, detail, fix) => [{ id: "email_provider", name: "Email sending (Resend)", status, detail, fix }];
  if (!env("RESEND_API_KEY")) return check("missing", "RESEND_API_KEY is not set, so the site can't send email.", "Create a key at resend.com/api-keys.");
  if (!from()) {
    return check("missing", "EMAIL_FROM is not set, so there's no sender and email reminders are off.",
      "Verify your domain at resend.com/domains, then set EMAIL_FROM, e.g. WhatIfThatsThePoint.com <reminders@yourdomain.com>.");
  }
  if (fromDomain() === "resend.dev") {
    return check("warn", "EMAIL_FROM uses Resend's test sender, which only delivers to your own Resend account's address.",
      "Verify your domain at resend.com/domains and send from it.");
  }
  try {
    const { data = [] } = await resend("/domains");
    const domain = data.find((d) => d.name === fromDomain());
    return domain?.status === "verified"
      ? check("ok", `Sending from ${from()}.`)
      : check("missing", `Resend hasn't verified ${fromDomain() || "the domain in EMAIL_FROM"}, so emails are refused.`, "Add its DNS records at resend.com/domains.");
  } catch (e) {
    // A key with only sending access can't list domains, which is fine.
    if (e.code === "restricted_api_key") return check("ok", `Sending from ${from()}. (This key can only send, so the domain wasn't checked.)`);
    if (e.status === 401 || e.status === 403) return check("missing", "Resend rejected RESEND_API_KEY.", "Create a new key at resend.com/api-keys.");
    return check("warn", `Couldn't reach Resend: ${e.message}`);
  }
}
