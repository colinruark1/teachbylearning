// Sends commitment reminders, follow-ups and daily challenge emails (lib/messaging). Called every few
// minutes by an external cron hitting POST /api/reminders (see api/reminders.js), or by
// `npm run reminders:dev` locally.
//
// For a commitment at time T on one of its days (in the user's time zone):
//   • reminder:  from T − remind_before_min until T + 30 min, once per local day
//   • follow-up: from T + 2 h until midnight, once per local day, only if nothing is logged
// Neither is sent if the user has already logged that habit today, or tapped Skip.
// Each goes to the member's verified phone, to their email if they turned that on and confirmed the
// address (lib/email-reminders.js), or to both. Emails also need the monthly subscription.
//
// Daily challenges are email only: one a day, at the time they picked (up to 3 h late), listing
// today's challenges in the communities they chose that they haven't done. None left, no email.
//
// Phone messages carry quick-reply buttons; providers without buttons fall back to the typed
// instructions in the text ("Reply SKIP…").
import { pool } from "./db.js";
import { HABITS, localNow, toMinutes, fmtClock } from "./habits.js";
import { deliver, todayUrl, CannotDeliver } from "./bot.js";
import { email } from "./messaging/index.js";
import { commitmentEmail, followupEmail, challengeEmail } from "./emails.js";
import { challengesLeft } from "./challenges.js";
import { paidSql, checkSubscriptions } from "./email-subscription.js";
import { beat } from "./heartbeat.js";

const LATE_GRACE_MIN = 30;     // stop sending a reminder this long after the start time
const FOLLOWUP_AFTER_MIN = 120;
const CHALLENGE_GRACE_MIN = 180; // stop sending the challenge email this long after its time

// Claim a send slot atomically so overlapping cron runs can't double-send.
async function claim(column, id, date) {
  const { rowCount } = await pool.query(
    `update habit_commitment set ${column} = $2 where id = $1 and ${column} is distinct from $2`, [id, date]);
  return rowCount === 1;
}

async function loggedToday(c, date) {
  const { rowCount } = await pool.query(
    "select 1 from habit_checkin where user_id = $1 and habit = $2 and day = $3 limit 1", [c.user_id, c.habit, date]);
  return rowCount > 0;
}

export async function runReminders(now = new Date()) {
  await checkSubscriptions().catch((e) => console.error(e)); // never hold up the reminders
  const { rows } = await pool.query(
    `select c.*, u.name as member_name, p.phone, p.last_inbound_at, case when e.user_id is not null then u.email end as email
     from habit_commitment c
     join "user" u on u.id = c.user_id
     left join phone_link p on p.user_id = c.user_id and p.verified_at is not null
     left join email_reminder e on e.user_id = c.user_id and e.commitments and u."emailVerified" and $1 and ${paidSql()}
     where c.active and (p.user_id is not null or e.user_id is not null)`, [email.configured()]);
  const sent = { reminders: 0, followups: 0, challenges: 0, undeliverable: 0 };

  // `undeliverable` counts phone messages only (the admin dashboard explains them by phone rules).
  const byPhone = async (c, text, opts) => {
    try {
      await deliver(c, text, opts);
      return true;
    } catch (e) {
      if (e instanceof CannotDeliver) sent.undeliverable++;
      else console.error(e);
      return false;
    }
  };
  const byEmail = async (to, message, idempotencyKey) => {
    try {
      await email.send({ to, ...message, idempotencyKey });
      return true;
    } catch (e) {
      console.error(e);
      return false;
    }
  };
  // Sends on every channel they have. True if any of them worked.
  const send = async (c, text, opts, message) => {
    const results = [c.phone && await byPhone(c, text, opts), c.email && await byEmail(c.email, message, `${opts.idempotencyKey}/email`)];
    return results.some(Boolean);
  };

  for (const c of rows) {
    const habit = HABITS[c.habit];
    if (!habit) continue;
    const L = localNow(c.timezone, now);
    if (!c.days.includes(L.dow)) continue;
    const at = toMinutes(c.time_local);

    const remindFrom = Math.max(0, at - c.remind_before_min);
    if (L.minutes >= remindFrom && L.minutes < at + LATE_GRACE_MIN && c.last_reminded_on !== L.date) {
      if (!(await loggedToday(c, L.date)) && (await claim("last_reminded_on", c.id, L.date))) {
        const ok = await send(c, `${habit.reminder(fmtClock(at))}\n\nYou said: “${c.statement}”\n\nReply SKIP to take today off.`, {
          buttons: [{ slug: `otw:${c.id}`, text: "💪 On my way" }, { slug: `skip:${c.id}`, text: "Skip today" }],
          idempotencyKey: `reminder/${c.id}/${L.date}/${c.time_local}`,
        }, commitmentEmail(c, at));
        if (ok) sent.reminders++;
      }
    }

    const followAt = at + FOLLOWUP_AFTER_MIN;
    if (followAt < 24 * 60 && L.minutes >= followAt && c.last_followup_on !== L.date) {
      if (!(await loggedToday(c, L.date)) && (await claim("last_followup_on", c.id, L.date))) {
        const ok = await send(c, `${habit.followup}\n\n${todayUrl(c.habit)}`, {
          buttons: [{ slug: `done:${c.habit}`, text: "Done ✅" }, { slug: `skip:${c.id}`, text: "Skipped today" }],
          idempotencyKey: `followup/${c.id}/${L.date}/${c.time_local}`,
        }, followupEmail(c));
        if (ok) sent.followups++;
      }
    }
  }

  if (email.configured()) sent.challenges = await sendChallenges(now, byEmail);
  await beat("reminders_tick", { ...sent, commitments: rows.length });
  return sent;
}

async function sendChallenges(now, byEmail) {
  const { rows } = await pool.query(
    `select e.*, u.email, u.name from email_reminder e join "user" u on u.id = e.user_id
     where cardinality(e.challenges) > 0 and u."emailVerified" and ${paidSql()}`);
  let count = 0;
  for (const r of rows) {
    const L = localNow(r.timezone, now);
    const at = toMinutes(r.challenge_time);
    if (L.minutes < at || L.minutes >= at + CHALLENGE_GRACE_MIN || r.last_challenge_on === L.date) continue;
    const left = await challengesLeft(r.user_id, r.challenges, L.date);
    if (!left.length) continue;
    // Claimed first, so overlapping runs can't both send.
    const { rowCount } = await pool.query(
      "update email_reminder set last_challenge_on = $2 where user_id = $1 and last_challenge_on is distinct from $2", [r.user_id, L.date]);
    if (rowCount && await byEmail(r.email, challengeEmail(r.user_id, r.name, left), `challenges/${r.user_id}/${L.date}`)) count++;
  }
  return count;
}
