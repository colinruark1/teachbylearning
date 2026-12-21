// Daily challenges: one per community per day, written by admins on the admin dashboard
// (api/admin.js) and shown on the community's page that day (api/communities.js).
// Table: daily_challenge (lib/schema.sql). Members work through its timed sections
// (stream-platform/challenge.js), then submit a response (submitChallenge in api/communities.js).
//
// Days are plain calendar dates. Each member sees the challenge for the date where they are,
// so the browser sends its local date.
import { pool } from "./db.js";
import { HttpError, bad, str } from "./http.js";
import { CHALLENGE_NAMES } from "./communities.js";

// Communities that can have daily challenges. Mirrors `challenges: true` in SKILLS
// (stream-platform/skills.js); keep them in sync.
export const CHALLENGE_COMMUNITIES = Object.keys(CHALLENGE_NAMES);

const DAY_MS = 864e5;
const utcDay = (offset = 0) => new Date(Date.now() + offset * DAY_MS).toISOString().slice(0, 10);

// A real "YYYY-MM-DD" date, or null.
function dayOf(raw) {
  if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const d = new Date(`${raw}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === raw ? raw : null;
}

const requireCommunity = (skill) => {
  if (!CHALLENGE_COMMUNITIES.includes(skill)) bad("That community doesn't have daily challenges.");
  return skill;
};

// The day of a challenge members can see or respond to right now, or a 400.
export function currentDay(raw) {
  const day = dayOf(raw);
  if (!day || day < utcDay(-1) || day > utcDay(1)) bad("Challenges are only available for today.");
  return day;
}

// Challenges written before sections existed run as a single section.
const withSteps = (c) => ({ ...c, steps: c.steps.length ? c.steps : [{ text: "Work on the challenge", minutes: 10 }] });

const MAX_STEPS = 8;
function parseSteps(raw, skill) {
  const steps = (Array.isArray(raw) ? raw : [])
    .map((s) => ({
      text: str(s?.text, 500), minutes: Number(s?.minutes),
      ...(skill === "speaking" && s?.record === true ? { record: true } : {}),
    }));
  const recordingSteps = steps.filter((s) => s.record);
  if (recordingSteps.length > 1) bad("Choose one section for recording.");
  if (recordingSteps.some((s) => !s.text)) bad("Add instructions to the recording section.");
  const timed = steps.filter((s) => s.text);
  if (!timed.length) bad("Add at least one timed section.");
  if (timed.length > MAX_STEPS) bad(`A challenge can have up to ${MAX_STEPS} sections.`);
  if (!timed.every((s) => Number.isInteger(s.minutes) && s.minutes >= 1 && s.minutes <= 180)) bad("Each section needs a time from 1 to 180 minutes.");
  return timed;
}

// For members: { [skill]: { title, body, steps } } for their local date. Somewhere on Earth it can be
// a day either side of UTC; any other date is refused, so upcoming challenges stay a surprise.
export async function challengesOn(raw) {
  const day = currentDay(raw);
  const { rows } = await pool.query(
    "select skill, title, body, steps from daily_challenge where day = $1 and skill = any($2)", [day, CHALLENGE_COMMUNITIES]);
  return Object.fromEntries(rows.map(({ skill, ...c }) => [skill, withSteps(c)]));
}

// For reminders: the day's challenges in these communities that the member hasn't responded to.
export async function challengesLeft(userId, skills, day) {
  const { rows } = await pool.query(
    `select c.skill, c.title, c.body, c.steps from daily_challenge c
     where c.day = $2 and c.skill = any($3) and c.skill = any($4) and not exists (
       select 1 from community_post p where p.user_id = $1 and p.skill = c.skill and p.challenge_day = c.day)
     order by c.skill`, [userId, day, skills, CHALLENGE_COMMUNITIES]);
  return rows.map(withSteps);
}

// For admins: everything from yesterday on.
export async function upcomingChallenges() {
  const { rows } = await pool.query(
    `select skill, day, title, body, steps, updated_at as "updatedAt" from daily_challenge
     where day >= $1 and skill = any($2) order by day, skill`, [utcDay(-1), CHALLENGE_COMMUNITIES]);
  return rows;
}

// Adds the challenge for a community and day, or replaces the one that's there.
export async function saveChallenge(admin, body) {
  const skill = requireCommunity(body?.skill);
  const day = dayOf(body?.day);
  if (!day) bad("Pick a date.");
  if (day < utcDay(-1)) bad("That day has already passed.");
  const title = str(body?.title, 140);
  if (!title) bad("Write the challenge first.");
  const steps = parseSteps(body?.steps, skill);
  const { rows } = await pool.query(
    `insert into daily_challenge (skill, day, title, body, updated_by, steps) values ($1, $2, $3, $4, $5, $6)
     on conflict (skill, day) do update
       set title = excluded.title, body = excluded.body, steps = excluded.steps, updated_by = excluded.updated_by, updated_at = now()
     returning skill, day, title, body, steps, updated_at as "updatedAt"`,
    [skill, day, title, str(body?.body, 2000), admin.id, JSON.stringify(steps)]);
  return rows[0];
}

export async function deleteChallenge(skill, rawDay) {
  const day = dayOf(rawDay);
  if (!day) throw new HttpError(404, "Not found.");
  await pool.query("delete from daily_challenge where skill = $1 and day = $2", [requireCommunity(skill), day]);
  return { ok: true };
}
