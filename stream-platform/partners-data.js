// Accountability partner prototype (partners.html). An ES module like portfolio-data.js.
//
//   memberFromPortfolio(p, asOf)  → a member summary (habits, schedule, recent follow-through) from a full portfolio
//   parseMembers(md)              → member summaries from demo/partners/members.md
//   findPartners(seeker, members) → ranked matches with a score out of 100 and plain-English reasons
//   parsePartnerships(md)         → { partnerships, messages } from demo/partners/partnerships.md
//   withOutcomes(messages, bySlug)→ each nudge with what happened next (did they check in, how fast)
//
// The match is rules, not AI, so every point of the score can be explained to the member.
import { parseTables, portfolioStats, HABIT_NAMES } from "./portfolio-data.js";

const DOW = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY_MS = 864e5;
const toDate = (s) => new Date(`${s}T00:00:00Z`);
const minutes = (hhmm) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };
export const clock = (min) => {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60);
  return `${h % 12 || 12}:${String(m % 60).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};
const daysText = (days) => (days.length === 7 ? "every day" : days.slice().sort().map((d) => DAY_NAMES[d]).join(", "));
const list = (xs) => (xs.length < 3 ? xs.join(" and ") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

// Minutes a time zone is ahead of UTC on a given date.
function tzOffset(tz, isoDate) {
  const d = new Date(`${isoDate}T12:00:00Z`);
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).formatToParts(d).map((x) => [x.type, x.value]));
  return (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - d.getTime()) / 6e4;
}

/* ---------- Members ---------- */

// A member as the finder sees them on `asOf`: their schedule and last-4-weeks follow-through.
export function memberFromPortfolio(p, asOf, partnerships = []) {
  const from = new Date(toDate(asOf).getTime() - 27 * DAY_MS).toISOString().slice(0, 10);
  const recent = portfolioStats(p, { from, to: asOf });
  const before = p.checkins.filter((c) => c.date <= asOf).map((c) => c.date).sort();
  const slug = p.profile.Slug;
  const partnered = partnerships.some((x) => x.members.includes(slug) && x.since <= asOf);
  return {
    name: p.profile.Name, slug, location: p.profile.Location, tz: p.profile["Time zone"],
    habits: p.commitments.filter((c) => c.since <= asOf).map((c) => ({ habit: c.habit, days: c.days, time: minutes(c.time) })),
    rate: recent.overall.rate, lastActive: before[before.length - 1] || null,
    open: /^yes/i.test(p.profile["Open to a partner"] || "") && !partnered,
    hasPortfolio: true,
  };
}

export function parseMembers(md) {
  return (parseTables(md).Members || []).map((r) => ({
    name: r.Name, slug: r.Slug, location: r.Location, tz: r["Time zone"],
    habits: r.Habits.split(/;\s*/).filter(Boolean).map((h) => {
      const [, habit, days, time] = h.match(/^(\w+)@(.+?)\s+(\d{1,2}:\d{2})$/);
      return { habit, days: /daily/i.test(days) ? [0, 1, 2, 3, 4, 5, 6] : days.split(/,\s*/).map((d) => DOW[d]), time: minutes(time) };
    }),
    rate: Number(r["Follow-through"]) || 0, lastActive: r["Last active"], open: /^yes/i.test(r["Open to a partner"]),
    hasPortfolio: false,
  }));
}

/* ---------- Matching ---------- */

// Weights add up to 100.
export const WEIGHTS = { habits: 40, schedule: 25, reliability: 25, activity: 10 };

export function findPartners(seeker, members, asOf) {
  const candidates = members.filter((m) => m.slug !== seeker.slug);
  const closed = candidates.filter((m) => !m.open);
  const scored = candidates.filter((m) => m.open).map((m) => score(seeker, m, asOf));
  const matches = scored.filter((x) => x.shared.length).sort((a, b) => b.score - a.score);
  return { matches, considered: candidates.length, notLooking: closed.length, noOverlap: scored.length - matches.length };
}

function score(seeker, m, asOf) {
  const shift = tzOffset(seeker.tz, asOf) - tzOffset(m.tz, asOf); // add to m's clock to get seeker's clock
  const shared = seeker.habits.filter((h) => m.habits.some((x) => x.habit === h.habit));
  const reasons = [], cautions = [];

  const habitPts = WEIGHTS.habits * (shared.length / seeker.habits.length);
  if (shared.length) reasons.push(`Also does ${list(shared.map((h) => HABIT_NAMES[h.habit] || h.habit))}`);

  // Schedule: for each shared habit, how many of the seeker's days the candidate also covers,
  // times how close their start times are (full marks within 0 min, none at 2 hours apart).
  let fit = 0;
  for (const h of shared) {
    const x = m.habits.find((y) => y.habit === h.habit);
    const dayFit = h.days.filter((d) => x.days.includes(d)).length / h.days.length;
    let gap = Math.abs(x.time + shift - h.time) % 1440;
    gap = Math.min(gap, 1440 - gap);
    const timeFit = Math.max(0, 1 - gap / 120);
    fit += dayFit * timeFit;
    const name = HABIT_NAMES[h.habit] || h.habit;
    const theirs = clock(x.time + shift);
    if (dayFit === 1 && gap === 0) reasons.push(`Same ${name} slot: ${clock(h.time)}, ${daysText(h.days)}`);
    else if (dayFit > 0 && gap <= 45) reasons.push(`${name} ${gap ? `${gap} min apart` : "at the same time"} (${theirs} your time)${dayFit < 1 ? ` on ${Math.round(dayFit * h.days.length)} of your ${h.days.length} days` : ""}`);
    else if (dayFit === 0) cautions.push(`${name} on different days (${daysText(x.days)})`);
    else cautions.push(`${name} at ${theirs} your time, ${Math.round(gap / 60 * 10) / 10} h from yours`);
  }
  const schedulePts = shared.length ? WEIGHTS.schedule * (fit / shared.length) : 0;
  if (shift) cautions.push(`${Math.abs(shift / 60)} h ${shift > 0 ? "behind" : "ahead of"} you (${m.tz.split("/").pop().replace(/_/g, " ")})`);

  // Reliability: someone who keeps their own commitments is more likely to keep checking on yours.
  const reliability = Math.min(1, Math.max(0, (m.rate - 50) / 45));
  const reliabilityPts = WEIGHTS.reliability * reliability;
  if (m.rate >= 85) reasons.push(`Keeps ${m.rate}% of sessions`);
  else if (m.rate < 70) cautions.push(`Keeps ${m.rate}% of sessions`);

  const idle = m.lastActive ? Math.round((toDate(asOf) - toDate(m.lastActive)) / DAY_MS) : 99;
  const activityPts = idle <= 2 ? WEIGHTS.activity : idle <= 7 ? WEIGHTS.activity / 2 : 0;
  if (idle <= 1) reasons.push(idle ? "Active yesterday" : "Active today");
  else if (idle > 7) cautions.push(`Last active ${idle} days ago`);

  const parts = { habits: habitPts, schedule: schedulePts, reliability: reliabilityPts, activity: activityPts };
  return {
    member: m, shared: shared.map((h) => h.habit), parts, reasons, cautions,
    score: Math.round(habitPts + schedulePts + reliabilityPts + activityPts),
  };
}

/* ---------- Partnerships ---------- */

export function parsePartnerships(md) {
  const t = parseTables(md);
  return {
    partnerships: (t.Partnerships || []).map((r) => ({
      members: r.Members.split(/,\s*/), since: r.Since, startedBy: r["Started by"], shared: r["Shared habits"].split(/,\s*/),
    })),
    messages: (t.Messages || []).map((r) => ({
      date: r.Date, time: r.Time, from: r.From, to: r.To, habit: r.Habit || null, kind: r.Kind, body: r.Message,
    })),
  };
}

// For each nudge: did the person nudged log that habit that day after the nudge, and how many
// minutes later? `bySlug` maps a slug to its parsed portfolio.
export function withOutcomes(messages, bySlug) {
  return messages.map((m) => {
    if (m.kind !== "nudge") return m;
    const sent = minutes(m.time);
    const after = (bySlug[m.to]?.checkins || [])
      .filter((c) => c.date === m.date && c.habit === m.habit)
      .map((c) => { let t = minutes(c.logged); if (t < 4 * 60 && sent > 12 * 60) t += 1440; return { c, t }; })
      .filter((x) => x.t >= sent).sort((a, b) => a.t - b.t)[0];
    return { ...m, outcome: after ? { checkedIn: true, minutesLater: after.t - sent, checkin: after.c } : { checkedIn: false } };
  });
}

// Before vs. since partnering, for each member, plus how nudges landed.
export function partnershipStats(partnership, bySlug, messages) {
  const { since } = partnership;
  const dayBefore = new Date(toDate(since).getTime() - DAY_MS).toISOString().slice(0, 10);
  const people = partnership.members.map((slug) => {
    const p = bySlug[slug];
    const before = portfolioStats(p, { to: dayBefore });
    const after = portfolioStats(p, { from: since });
    const received = messages.filter((m) => m.kind === "nudge" && m.to === slug);
    const answered = received.filter((m) => m.outcome?.checkedIn);
    const mins = answered.map((m) => m.outcome.minutesLater).sort((a, b) => a - b);
    return {
      slug, name: p.profile.Name, before: before.overall, after: after.overall,
      beforeDays: before.weeks.reduce((n, w) => n + w.scheduled, 0) ? Math.round((toDate(dayBefore) - toDate(before.start)) / DAY_MS) + 1 : 0,
      weeks: portfolioStats(p).weeks,
      nudgesSent: messages.filter((m) => m.kind === "nudge" && m.from === slug).length,
      nudgesReceived: received.length, nudgesAnswered: answered.length,
      medianMinutes: mins.length ? mins[Math.floor(mins.length / 2)] : null,
      cheersSent: messages.filter((m) => m.kind === "cheer" && m.from === slug).length,
    };
  });
  const partnerMessages = messages.filter((m) => partnership.members.includes(m.from) && partnership.members.includes(m.to));
  const last = partnerMessages.map((m) => m.date).sort().pop() || since;
  return { since, days: Math.round((toDate(last) - toDate(since)) / DAY_MS) + 1, people };
}

// The shared habits side by side, with the other member's times in the seeker's time zone.
export function sharedSchedule(seeker, member, asOf) {
  const shift = tzOffset(seeker.tz, asOf) - tzOffset(member.tz, asOf);
  return seeker.habits.flatMap((h) => {
    const x = member.habits.find((y) => y.habit === h.habit);
    return x ? [{ habit: h.habit, mine: `${clock(h.time)}, ${daysText(h.days)}`, theirs: `${clock(x.time + shift)}, ${daysText(x.days)}` }] : [];
  });
}
