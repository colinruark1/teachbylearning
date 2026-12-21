// How the site's emails look, and the links in their footers. The words are in lib/emails.js.
//
// buildEmail and buildReminder return { subject, text, html } (reminders add headers) for email.send
// in lib/messaging. Every email has a plain-text version, made from the same pieces.
//
// Email apps don't support CSS variables or stylesheets, so the colors are copied here from
// stream-platform/palette.css (:root), and styles are inline.
import { createHmac, timingSafeEqual } from "node:crypto";
import { baseURL } from "./db.js";

const COLORS = { page: "#f2f2f2", card: "#ffffff", line: "#dddddd", text: "#1a1a1a", muted: "#5f5f5f", button: "#262626", onButton: "#ffffff" };

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const oneLine = (s) => String(s).replace(/\s+/g, " ").trim();

export const siteLink = (path) => `${baseURL || ""}${path}`;

/* ---------- The pieces of an email: each is { text, html }, or null to leave it out ---------- */

export const paragraph = (words) => (words ? {
  text: words,
  html: `<p style="margin:0 0 14px;white-space:pre-line">${esc(words)}</p>`,
} : null);

export const heading = (words) => ({
  text: oneLine(words),
  html: `<h2 style="margin:20px 0 6px;font-size:17px;line-height:1.35;color:${COLORS.text}">${esc(oneLine(words))}</h2>`,
});

export const quote = (label, words) => ({
  text: `${label} “${words}”`,
  html: `<p style="margin:0 0 14px;color:${COLORS.muted}">${esc(label)} <i>“${esc(words)}”</i></p>`,
});

export const button = (label, url) => ({
  text: `${label}: ${url}`,
  html: `<p style="margin:0 0 18px"><a href="${esc(url)}" style="display:inline-block;padding:12px 20px;border-radius:6px;background:${COLORS.button};color:${COLORS.onButton};font-weight:700;text-decoration:none">${esc(label)}</a></p>`,
});

/* ---------- Whole emails ---------- */

// Puts the pieces on a white card. footer: plain words, or { text, html }.
export function buildEmail({ subject, body, footer }) {
  const pieces = body.filter(Boolean);
  const foot = typeof footer === "string" ? { text: footer, html: esc(footer) } : footer;
  return {
    subject: oneLine(subject),
    text: `${pieces.map((p) => p.text).join("\n\n")}\n\n--\n${foot.text}\n`,
    html: `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(oneLine(subject))}</title></head>
<body style="margin:0;padding:0;background:${COLORS.page}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${COLORS.page}"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:${COLORS.card};border:1px solid ${COLORS.line};border-radius:8px"><tr>
<td style="padding:24px;font-family:Inter,-apple-system,'Segoe UI',Helvetica,Arial,sans-serif;font-size:15px;line-height:1.5;color:${COLORS.text}">
<p style="margin:0 0 18px;font-size:13px;font-weight:700;color:${COLORS.muted}">WhatIfThatsThePoint.com</p>
${pieces.map((p) => p.html).join("\n")}
<p style="margin:22px 0 0;padding-top:14px;border-top:1px solid ${COLORS.line};font-size:12px;color:${COLORS.muted}">${foot.html}</p>
</td></tr></table></td></tr></table></body></html>`,
  };
}

// An email they can unsubscribe from: the footer gets links to Settings and to unsubscribe, and the
// headers give Gmail and others their own one-click Unsubscribe button.
export function buildReminder(userId, { subject, body, footer: { reason, settingsLabel, unsubscribeLabel } }) {
  const settings = siteLink("/stream-platform/settings.html#email-reminders");
  const off = unsubscribeUrl(userId);
  const link = (url, label) => `<a href="${esc(url)}" style="color:${COLORS.muted}">${esc(label)}</a>`;
  const footer = {
    text: `${reason}\n${settingsLabel}: ${settings}\n${unsubscribeLabel}: ${off}`,
    html: `${esc(reason)}<br>${link(settings, settingsLabel)} · ${link(off, unsubscribeLabel)}`,
  };
  return {
    ...buildEmail({ subject, body, footer }),
    headers: { "List-Unsubscribe": `<${off}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
  };
}

/* ---------- Unsubscribe links (api/unsubscribe.js) ---------- */

// They work without logging in, so the link is signed: nobody can make one for another account.
const signature = (userId) =>
  createHmac("sha256", process.env.BETTER_AUTH_SECRET).update(`unsubscribe:${userId}`).digest("base64url");

export const unsubscribeUrl = (userId) => siteLink(`/api/unsubscribe?${new URLSearchParams({ u: userId, t: signature(userId) })}`);

export function validUnsubscribe(userId, given) {
  if (!userId || !given) return false;
  const a = Buffer.from(signature(userId)), b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}
