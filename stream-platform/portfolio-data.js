// Portfolio data for the AI summary prototype (portfolio.html + api/portfolio.js).
// An ES module shared by the browser and the server, so both see the same numbers.
//
// A portfolio is a markdown file in demo/portfolios/<slug>.md: `## Sections` (and
// `### Subsections`) each holding a pipe table. See demo/portfolios/maya-okafor.md.
//   parsePortfolio(md)   → { profile, commitments, checkins, posts, … } (the Login section is dropped)
//   portfolioStats(p)    → follow-through, on-time rate, streaks, weekly series, progression
//   summaryPrompt(p, s)  → the text the AI reads
//   SUMMARY_SCHEMA       → the JSON shape the AI answers in
//   fallbackSummary(p,s) → the same shape, built by rules, for when the AI can't be reached

export const HABIT_NAMES = { leetcode: "LeetCode", gym: "Gym", reading: "Reading", poetry: "Poetry" };
const DOW = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const DAY_MS = 864e5;
// A session counts as on time when it started no later than this after the committed time.
// Its start is the logged time, minus its length when the check-in records one (gym minutes),
// since people log after finishing.
const ON_TIME_GRACE_MIN = 60;

/* ---------- Parsing ---------- */

const splitRow = (line) =>
  line.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));

// { "Section" | "Section › Subsection": [rowObject, …] }
export function parseTables(md) {
  const tables = {};
  let section = "", sub = "", header = null;
  for (const line of md.split(/\r?\n/)) {
    const h = line.match(/^(#{2,3})\s+(.*)$/);
    if (h) {
      if (h[1] === "##") { section = h[2].trim(); sub = ""; } else sub = h[2].trim();
      header = null;
      continue;
    }
    if (!line.trim().startsWith("|")) { header = null; continue; }
    const cells = splitRow(line);
    if (!header) { header = cells; continue; }
    if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
    const key = sub ? `${section} › ${sub}` : section;
    (tables[key] ??= []).push(Object.fromEntries(header.map((k, i) => [k, cells[i] ?? ""])));
  }
  return tables;
}

const kv = (rows) => Object.fromEntries((rows || []).map((r) => [r.Field, r.Value]));
const details = (s) => Object.fromEntries(
  (s || "").split(/;\s*/).filter(Boolean).map((p) => { const i = p.indexOf("="); return [p.slice(0, i).trim(), p.slice(i + 1).trim()]; }));
const minutes = (hhmm) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };

export function parsePortfolio(md) {
  const t = parseTables(md);
  // The Login section is deliberately never read: credentials stay out of the page and the AI.
  const profile = kv(t.Profile);
  const commitments = (t.Commitments || []).map((r) => ({
    habit: r.Habit, statement: r.Statement, days: r.Days.split(/,\s*/).map((d) => DOW[d]),
    time: r.Time, remindBefore: Number(r["Remind before"]), sharesTo: r["Shares to"], since: r.Since,
  }));
  const checkins = (t["Check-ins"] || []).map((r) => ({
    date: r.Date, habit: r.Habit, logged: r.Logged, proof: r.Proof,
    details: details(r.Details), reflection: r.Reflection, post: r.Post || null,
  }));
  const byPost = Object.fromEntries(checkins.filter((c) => c.post).map((c) => [c.post, c]));
  const received = t["Community posts › Comments received"] || [];
  const posts = (t["Community posts"] || []).map((r) => {
    const c = byPost[r.Id];
    return {
      id: r.Id, date: r.Date, community: r.Community, likes: Number(r.Likes) || 0, checkin: c,
      body: c ? [habitSummary(c), c.reflection].filter(Boolean).join(" — ") : "",
      comments: received.filter((x) => x.Post === r.Id).map((x) => ({ date: x.Date, from: x.From, body: x.Comment })),
    };
  });
  return {
    profile, commitments, checkins, posts,
    commentsGiven: (t["Community posts › Comments given"] || []).map((r) => ({
      date: r.Date, community: r.Community, to: r["On a post by"], body: r.Comment })),
    skips: (t["Reminder bot › Skips"] || []).map((r) => ({ date: r.Date, habit: r.Habit, reason: r.Reason })),
    replies: (t["Reminder bot › Other replies"] || []).map((r) => ({ reply: r.Reply, count: Number(r.Count) || 0 })),
  };
}

// The one-line recap the app shows for a check-in (mirrors `summary` in habits.js).
export function habitSummary(c) {
  const d = c.details;
  switch (c.habit) {
    case "leetcode": return [d.problem, d.difficulty, d.language].filter(Boolean).join(" · ");
    case "gym": return [d.workout, d.minutes && `${d.minutes} min`, d.highlights].filter(Boolean).join(" · ");
    case "reading": return [d.book && `${d.book}${d.author ? ` by ${d.author}` : ""}`, d.pages && `${d.pages} pages`].filter(Boolean).join(" · ");
    case "poetry": return [d.title && `“${d.title}”`, d.form].filter(Boolean).join(" · ");
    default: return "";
  }
}

/* ---------- Stats ---------- */

const toDate = (s) => new Date(`${s}T00:00:00Z`);
const iso = (d) => d.toISOString().slice(0, 10);
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

// `range` limits the stats to { from, to } (inclusive "YYYY-MM-DD", either optional), e.g. "as of
// the day they looked for a partner" or "since they partnered up".
export function portfolioStats(p, range = {}) {
  const inRange = (d) => (!range.from || d >= range.from) && (!range.to || d <= range.to);
  p = { ...p, checkins: p.checkins.filter((c) => inRange(c.date)), skips: p.skips.filter((x) => inRange(x.date)),
    posts: p.posts.filter((x) => inRange(x.date)), commentsGiven: p.commentsGiven.filter((x) => inRange(x.date)) };
  const dates = p.checkins.map((c) => c.date).sort();
  const since = p.commitments.map((c) => c.since).sort()[0] || dates[0];
  const start = range.from && range.from > since ? range.from : since;
  const end = range.to || dates[dates.length - 1];
  const totalDays = Math.round((toDate(end) - toDate(start)) / DAY_MS) + 1;
  const mid = iso(new Date(toDate(start).getTime() + Math.floor(totalDays / 2) * DAY_MS));
  const skipSet = new Set(p.skips.map((s) => `${s.date}:${s.habit}`));
  const done = new Set(p.checkins.map((c) => `${c.date}:${c.habit}`));

  const weeks = Array.from({ length: Math.ceil(totalDays / 7) }, (_, i) => ({
    start: iso(new Date(toDate(start).getTime() + i * 7 * DAY_MS)), scheduled: 0, done: 0 }));

  const habits = p.commitments.map((cm) => {
    const sessions = []; // each scheduled session: { date, status: done | skipped | missed }
    for (let i = 0; i < totalDays; i++) {
      const d = new Date(toDate(start).getTime() + i * DAY_MS);
      if (iso(d) < cm.since || !inRange(iso(d)) || !cm.days.includes(d.getUTCDay())) continue;
      const key = `${iso(d)}:${cm.habit}`;
      const status = done.has(key) ? "done" : skipSet.has(key) ? "skipped" : "missed";
      sessions.push({ date: iso(d), status });
      const w = weeks[Math.floor(i / 7)];
      w.scheduled++; if (status === "done") w.done++;
    }
    const mine = p.checkins.filter((c) => c.habit === cm.habit);
    const scheduledDays = new Set(sessions.map((s) => s.date));
    const onSchedule = mine.filter((c) => scheduledDays.has(c.date));
    const onTime = onSchedule.filter((c) => {
      let late = minutes(c.logged) - (Number(c.details.minutes) || 0) - minutes(cm.time);
      if (late < -12 * 60) late += 24 * 60; // logged after midnight
      return late <= ON_TIME_GRACE_MIN;
    }).length;
    let longest = 0, run = 0;
    for (const s of sessions) { run = s.status === "done" ? run + 1 : 0; longest = Math.max(longest, run); }
    const half = (a) => { const xs = sessions.filter((s) => (a ? s.date < mid : s.date >= mid)); return pct(xs.filter((s) => s.status === "done").length, xs.length); };
    const doneN = sessions.filter((s) => s.status === "done").length;
    return {
      habit: cm.habit, name: HABIT_NAMES[cm.habit] || cm.habit, statement: cm.statement, sharesTo: cm.sharesTo,
      scheduled: sessions.length, done: doneN, rate: pct(doneN, sessions.length),
      skipped: sessions.filter((s) => s.status === "skipped").length,
      missed: sessions.filter((s) => s.status === "missed").map((s) => s.date),
      onTimeRate: pct(onTime, onSchedule.length),
      longestStreak: longest, currentStreak: run,
      firstHalfRate: half(true), secondHalfRate: half(false),
      makeups: mine.filter((c) => !scheduledDays.has(c.date)).map((c) => c.date),
      progress: progression(cm.habit, mine),
    };
  });

  const sum = (k) => habits.reduce((n, h) => n + (Array.isArray(h[k]) ? h[k].length : h[k]), 0);
  const scheduled = sum("scheduled"), doneN = sum("done");
  const onTimeN = habits.reduce((n, h) => n + Math.round((h.onTimeRate / 100) * h.done), 0);
  return {
    start, end, weeksCount: Math.round(totalDays / 7), weeks: weeks.map((w) => ({ ...w, rate: pct(w.done, w.scheduled) })),
    overall: {
      scheduled, done: doneN, rate: pct(doneN, scheduled), onTimeRate: pct(onTimeN, doneN),
      announcedSkips: sum("skipped"), silentMisses: sum("missed"), makeups: sum("makeups"),
      checkins: p.checkins.length, longestStreak: Math.max(0, ...habits.map((h) => h.longestStreak)),
    },
    habits,
    community: {
      posts: p.posts.length, likes: p.posts.reduce((n, x) => n + x.likes, 0),
      commentsReceived: p.posts.reduce((n, x) => n + x.comments.length, 0), commentsGiven: p.commentsGiven.length,
    },
  };
}

// What got better over time, per habit: one short line plus the numbers behind it.
function progression(habit, cs) {
  if (!cs.length) return { line: "No sessions yet." };
  const half = Math.ceil(cs.length / 2);
  if (habit === "leetcode") {
    const count = (xs, d) => xs.filter((c) => c.details.difficulty === d).length;
    const [a, b] = [cs.slice(0, half), cs.slice(half)];
    const hard = count(cs, "Hard"), med = count(cs, "Medium"), easy = count(cs, "Easy");
    return {
      line: `${cs.length} problems: ${easy} Easy, ${med} Medium, ${hard} Hard. Medium/Hard share went from ${pct(a.length - count(a, "Easy"), a.length)}% to ${pct(b.length - count(b, "Easy"), b.length)}%.`,
      easy, medium: med, hard,
    };
  }
  if (habit === "gym") {
    const lifts = {};
    for (const c of cs) {
      for (const m of (c.details.highlights || "").matchAll(/(Squat|Bench|Deadlift)[^@]*@\s*(\d+)\s*lb/g)) {
        (lifts[m[1]] ??= { first: Number(m[2]) }).last = Number(m[2]);
      }
    }
    const parts = Object.entries(lifts).map(([k, v]) => `${k} ${v.first}→${v.last} lb`);
    const mins = cs.reduce((n, c) => n + (Number(c.details.minutes) || 0), 0);
    return { line: `${cs.length} sessions, ${Math.round(mins / 60)} hours. ${parts.join(", ")}.`, lifts, hours: Math.round(mins / 60) };
  }
  if (habit === "reading") {
    const pages = cs.reduce((n, c) => n + (Number(c.details.pages) || 0), 0);
    const finished = cs.filter((c) => /^Finished /.test(c.reflection)).map((c) => c.reflection.replace(/^Finished |!$/g, ""));
    const books = [...new Set(cs.map((c) => c.details.book))];
    return { line: `${pages.toLocaleString("en-US")} pages across ${books.length} books; finished ${finished.length} (${finished.join(", ")}).`, pages, books, finished };
  }
  if (habit === "poetry") {
    const forms = [...new Set(cs.map((c) => c.details.form))];
    return { line: `${cs.length} poems in ${forms.length} forms (${forms.join(", ")}).`, forms };
  }
  return { line: `${cs.length} sessions.` };
}

/* ---------- AI prompt + answer shape ---------- */

export const SUMMARY_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["rating", "headline", "overview", "strengths", "watch_outs", "work_style", "interview_questions"],
  properties: {
    rating: {
      type: "string", enum: ["Exceptional", "Strong", "Steady", "Building", "Inconsistent"],
      description: "How reliably they do what they commit to. Strong ≈ 85–94% follow-through with good recovery after misses.",
    },
    headline: { type: "string", description: "One sentence, under 20 words, a hiring manager could repeat." },
    overview: { type: "string", description: "2–3 sentences on how consistent they are and how they handle setbacks." },
    strengths: {
      type: "array", description: "2–4 strengths, each backed by specific evidence (dates, numbers, problem or book names).",
      items: { type: "object", additionalProperties: false, required: ["point", "evidence"],
        properties: { point: { type: "string" }, evidence: { type: "string" } } },
    },
    watch_outs: {
      type: "array", description: "1–3 honest gaps or patterns to watch, each with evidence. Fair, not harsh.",
      items: { type: "object", additionalProperties: false, required: ["point", "evidence"],
        properties: { point: { type: "string" }, evidence: { type: "string" } } },
    },
    work_style: { type: "array", description: "3–5 short phrases (2–5 words each) describing how they work.", items: { type: "string" } },
    interview_questions: { type: "array", description: "2–3 questions an interviewer could ask to dig into this record.", items: { type: "string" } },
  },
};

export const SUMMARY_SYSTEM = `You summarize a person's habit portfolio for hiring managers. The reader has under a minute and wants to know one thing: when this person commits to doing work on a schedule, do they follow through, and how do they handle the days they can't?

The portfolio comes from a habit app: the person commits to habits on set days and times, logs each session with proof and a short reflection, and can share sessions to communities. The app's statistics are computed exactly; use them for every number and never recount the raw log. Use the log for evidence: dates, problem names, books, reflections, quotes.

Rules:
- Every claim must be supported by the data. Cite specifics.
- Treat the habits as evidence of follow-through, learning, and how the person handles setbacks. Don't judge their body, fitness level, health, artistic taste, family, religion, or personal life, and don't guess at reasons for misses beyond what they wrote themselves.
- A skip announced in advance with a reason is different from a silent miss. Say so when it matters.
- If they have an accountability partner, how they respond to nudges and whether they support their partner is evidence of how they work with others. A big jump after partnering is worth naming, and so is relying on reminders.
- Be honest about gaps, but fair: a short dip with a clear recovery is a normal pattern.
- Plain, specific English, third person, using their first name. No hype words ("rockstar", "passionate", "incredible").`;

// `partner` (optional): { name, since, shared, me } from partners-data.js partnershipStats.
export function summaryPrompt(p, s, partner = null) {
  const pr = p.profile;
  const habitLines = s.habits.map((h) =>
    `- ${h.name}: "${h.statement}" Shared to: ${h.sharesTo}.
  Follow-through ${h.done}/${h.scheduled} (${h.rate}%); announced skips ${h.skipped}; silent misses ${h.missed.length}${h.missed.length ? ` (${h.missed.join(", ")})` : ""}; make-up sessions ${h.makeups.length}${h.makeups.length ? ` (${h.makeups.join(", ")})` : ""}.
  On time ${h.onTimeRate}% (started within ${ON_TIME_GRACE_MIN} min of the committed time). Longest streak ${h.longestStreak}, current streak ${h.currentStreak} sessions.
  First half ${h.firstHalfRate}% → second half ${h.secondHalfRate}%. Progress: ${h.progress.line}`).join("\n");
  const weekly = s.weeks.map((w) => `${w.start}: ${w.done}/${w.scheduled}`).join("; ");
  const log = p.checkins.map((c) =>
    `${c.date} ${c.logged} ${c.habit}: ${habitSummary(c)}${c.reflection ? ` | "${c.reflection}"` : ""}${c.post ? ` [shared ${c.post}]` : ""}`).join("\n");
  const skips = p.skips.map((x) => `${x.date} ${x.habit}: "${x.reason}"`).join("\n") || "none";
  const posts = p.posts.filter((x) => x.comments.length).map((x) =>
    `${x.id} (${x.community}, ${x.likes} likes): ${x.comments.map((c) => `${c.from}: "${c.body}"`).join(" ")}`).join("\n");
  const given = p.commentsGiven.map((c) => `${c.date} to ${c.to} (${c.community}): "${c.body}"`).join("\n");

  return `Summarize this portfolio for a hiring manager.

<profile>
Name: ${pr.Name}
Headline: ${pr.Headline}
Looking for: ${pr["Looking for"]}
Bio: ${pr.Bio}
Member since: ${pr["Member since"]}
</profile>

<statistics period="${s.start} to ${s.end}, ${s.weeksCount} weeks">
Overall follow-through: ${s.overall.done}/${s.overall.scheduled} scheduled sessions (${s.overall.rate}%). On time: ${s.overall.onTimeRate}%.
Announced skips: ${s.overall.announcedSkips}. Silent misses: ${s.overall.silentMisses}. Make-up sessions: ${s.overall.makeups}.
Community: ${s.community.posts} posts shared, ${s.community.likes} likes, ${s.community.commentsReceived} comments received, ${s.community.commentsGiven} comments left on other members' posts.
Weekly (sessions done/scheduled, by week starting): ${weekly}

Per habit:
${habitLines}
</statistics>

<skips_announced_in_advance>
${skips}
</skips_announced_in_advance>

<check_in_log>
${log}
</check_in_log>

<comments_received>
${posts || "none"}
</comments_received>

<comments_given>
${given || "none"}
</comments_given>${partner ? `

<accountability_partner>
Partner: ${partner.name}, since ${partner.since}. Shared habits: ${partner.shared.map((h) => HABIT_NAMES[h] || h).join(", ")}. Partners see each other's check-ins and can nudge when one is missing.
Follow-through before partnering: ${partner.me.before.done}/${partner.me.before.scheduled} (${partner.me.before.rate}%). Since: ${partner.me.after.done}/${partner.me.after.scheduled} (${partner.me.after.rate}%).
Nudges received: ${partner.me.nudgesReceived}; followed by a check-in: ${partner.me.nudgesAnswered}${partner.me.medianMinutes != null ? ` (median ${partner.me.medianMinutes} min later)` : ""}.
Nudges sent to the partner: ${partner.me.nudgesSent}. Cheers sent: ${partner.me.cheersSent}.
</accountability_partner>` : ""}`;
}

/* ---------- Rule-based stand-in ---------- */

// Same shape as the AI's answer, built from the stats alone. Shown (and labelled) when the
// AI isn't reachable, e.g. on a static server without the API.
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export function fallbackSummary(p, s) {
  const name = (p.profile.Name || "This member").split(" ")[0];
  const o = s.overall;
  const rating = o.rate >= 95 ? "Exceptional" : o.rate >= 85 ? "Strong" : o.rate >= 75 ? "Steady" : o.rate >= 60 ? "Building" : "Inconsistent";
  const best = [...s.habits].sort((a, b) => b.rate - a.rate)[0];
  const worst = [...s.habits].sort((a, b) => a.rate - b.rate)[0];
  const worstWeek = [...s.weeks].filter((w) => w.scheduled).sort((a, b) => a.rate - b.rate)[0];
  const weekOf = new Date(`${worstWeek.start}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" });
  return {
    rating,
    headline: `${name} kept ${o.rate}% of ${o.scheduled} scheduled sessions over ${s.weeksCount} weeks.`,
    overview: `${name} logged ${o.checkins} sessions across ${s.habits.length} habits, ${o.onTimeRate}% of them on time. ${o.announcedSkips} misses were announced in advance; ${o.silentMisses} were not.`,
    strengths: [
      { point: `Most consistent at ${best.name}`, evidence: `${best.done}/${best.scheduled} sessions (${best.rate}%), longest streak ${best.longestStreak}.` },
      { point: "Shows measurable progress", evidence: s.habits.map((h) => h.progress.line).slice(0, 2).join(" ") },
    ],
    watch_outs: [
      { point: `${worst.name} is the least consistent habit`, evidence: `${worst.rate}% follow-through, ${plural(worst.missed.length, "silent miss", "silent misses")}.` },
      { point: "Lowest week", evidence: `Week of ${weekOf}: ${worstWeek.done}/${worstWeek.scheduled} sessions.` },
    ],
    work_style: [o.announcedSkips ? "Flags misses ahead" : "Rarely misses", `${o.onTimeRate}% on time`, s.community.posts ? "Works in public" : "Works privately"],
    interview_questions: [
      `What happened the week of ${weekOf}, and what did you change afterwards?`,
      `How do you decide what to do when a commitment conflicts with a deadline?`,
    ],
  };
}
