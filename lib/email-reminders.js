// Email reminder settings: what each member asked to be emailed about. Table: email_reminder
// (lib/schema.sql). The UI is stream-platform/email-reminders.js; lib/reminders.js does the sending.
//
// Everything is off until the member turns it on. Sign-up doesn't verify addresses, so the first
// time they turn something on they get a confirmation email, and no reminder goes out until the
// link in it is clicked (Better Auth then sets "user"."emailVerified").
import { pool } from "./db.js";
import { auth } from "./auth.js";
import { HttpError, bad } from "./http.js";
import { email } from "./messaging/index.js";
import { isTimeZone } from "./habits.js";
import { CHALLENGE_COMMUNITIES } from "./challenges.js";
import { CHALLENGE_NAMES } from "./communities.js";

const RESEND_AFTER_MIN = 5;
const LINK_HOURS = 24; // matches emailVerification.expiresIn in lib/auth.js

export async function emailStatus(userId) {
  const { rows: [r] } = await pool.query(
    `select u.email as address, u."emailVerified" as confirmed, coalesce(e.commitments, false) as commitments,
            coalesce(e.challenges, '{}') as challenges, to_char(coalesce(e.challenge_time, '09:00'), 'HH24:MI') as "challengeTime",
            coalesce(e.confirm_sent_at > now() - make_interval(hours => $2), false) as "confirmSent",
            exists (select 1 from app_heartbeat where key = 'reminders_tick' and at > now() - interval '1 hour') as running
     from "user" u left join email_reminder e on e.user_id = u.id where u.id = $1`, [userId, LINK_HOURS]);
  return {
    ...r, // running: the scheduler is calling POST /api/reminders, so reminders really go out
    configured: email.configured(),
    communities: CHALLENGE_COMMUNITIES.map((id) => ({ id, name: CHALLENGE_NAMES[id] })),
  };
}

// body: { commitments, challenges: [community id], challengeTime: "HH:MM", timezone }
export async function saveEmailReminders(request, user, body) {
  const challenges = [...new Set(Array.isArray(body?.challenges) ? body.challenges : [])];
  if (!challenges.every((id) => CHALLENGE_COMMUNITIES.includes(id))) bad("That community doesn't have daily challenges.");
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(body?.challengeTime || "")) bad("Pick a time.");
  if (!isTimeZone(body.timezone)) bad("Unknown time zone.");
  const commitments = body.commitments === true;
  const on = commitments || challenges.length > 0;
  if (on && !email.configured()) throw new HttpError(503, "Email reminders aren't set up on this server yet.");
  await pool.query(
    `insert into email_reminder (user_id, commitments, challenges, challenge_time, timezone) values ($1, $2, $3, $4, $5)
     on conflict (user_id) do update set commitments = excluded.commitments, challenges = excluded.challenges,
       challenge_time = excluded.challenge_time, timezone = excluded.timezone, updated_at = now()`,
    [user.id, commitments, challenges, body.challengeTime, body.timezone]);
  // One confirmation covers every box they tick while its link still works.
  if (on) await sendConfirmation(request, user, LINK_HOURS * 60);
  return emailStatus(user.id);
}

export async function resendConfirmation(request, user) {
  if (!email.configured()) throw new HttpError(503, "Email reminders aren't set up on this server yet.");
  const sent = await sendConfirmation(request, user, RESEND_AFTER_MIN);
  const status = await emailStatus(user.id);
  if (!sent && !status.confirmed) bad("We sent one a few minutes ago. Check your spam folder, or try again shortly.");
  return status;
}

// Sends the confirmation link unless they're confirmed or one went out in the last `minutes`.
async function sendConfirmation(request, user, minutes) {
  const { rowCount } = await pool.query(
    `update email_reminder e set confirm_sent_at = now() from "user" u
     where e.user_id = $1 and u.id = e.user_id and not u."emailVerified"
       and (e.confirm_sent_at is null or e.confirm_sent_at < now() - make_interval(mins => $2))`, [user.id, minutes]);
  if (!rowCount) return false;
  try {
    await auth.api.sendVerificationEmail({
      headers: request.headers,
      body: { email: user.email, callbackURL: "/stream-platform/settings.html?email=confirmed" },
    });
    return true;
  } catch (e) {
    console.error(e);
    await pool.query("update email_reminder set confirm_sent_at = null where user_id = $1", [user.id]);
    throw new HttpError(502, "We couldn't send the confirmation email. Try again in a moment.");
  }
}

export const unsubscribe = (userId) =>
  pool.query("update email_reminder set commitments = false, challenges = '{}', updated_at = now() where user_id = $1", [userId]);
