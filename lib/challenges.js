// Daily challenges: one per community per day, written by admins on the admin dashboard
// (api/admin.js) and shown on the community's page that day (api/communities.js).
// Table: daily_challenge (lib/schema.sql).
//
// Days are plain calendar dates. Each member sees the challenge for the date where they are,
// so the browser sends its local date.
import { pool } from "./db.js";
import { HttpError, bad, str } from "./http.js";

// Communities that can have daily challenges. Mirrors `challenges: true` in SKILLS
// (stream-platform/skills.js); keep them in sync.
export const CHALLENGE_COMMUNITIES = ["writing", "art", "speaking"];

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

// For members: { [skill]: { title, body } } for their local date. Somewhere on Earth it can be
// a day either side of UTC; any other date is refused, so upcoming challenges stay a surprise.
export async function challengesOn(raw) {
  const day = dayOf(raw);
  if (!day || day < utcDay(-1) || day > utcDay(1)) bad("Challenges are only available for today.");
  const { rows } = await pool.query(
    "select skill, title, body from daily_challenge where day = $1 and skill = any($2)", [day, CHALLENGE_COMMUNITIES]);
  return Object.fromEntries(rows.map(({ skill, title, body }) => [skill, { title, body }]));
}

// For admins: everything from yesterday on.
export async function upcomingChallenges() {
  const { rows } = await pool.query(
    `select skill, day, title, body, updated_at as "updatedAt" from daily_challenge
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
  const { rows } = await pool.query(
    `insert into daily_challenge (skill, day, title, body, updated_by) values ($1, $2, $3, $4, $5)
     on conflict (skill, day) do update
       set title = excluded.title, body = excluded.body, updated_by = excluded.updated_by, updated_at = now()
     returning skill, day, title, body, updated_at as "updatedAt"`,
    [skill, day, title, str(body?.body, 2000), admin.id]);
  return rows[0];
}

export async function deleteChallenge(skill, rawDay) {
  const day = dayOf(rawDay);
  if (!day) throw new HttpError(404, "Not found.");
  await pool.query("delete from daily_challenge where skill = $1 and day = $2", [requireCommunity(skill), day]);
  return { ok: true };
}
