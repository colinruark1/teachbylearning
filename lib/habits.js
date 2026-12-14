// Server-side habit definitions: ids, names and the bot's message copy.
// The UI side (proof types, detail fields) lives in stream-platform/habits.js;
// keep the ids in sync. `community`/`sub`: where check-ins are shared by default (habit.skill/sub there).

export const HABITS = {
  gym: {
    name: "the gym", community: "fitness", sub: "Weightlifting",
    reminder: (at) => `Reminder to go to the gym at ${at}! Think about any questions you have regarding your form or progress, and log them on the app to research later.`,
    followup: "Already went today? Log it on the app to track it.",
  },
  poetry: {
    name: "poetry", community: "writing", sub: "Creative Writing",
    reminder: (at) => `You have a poetry writing session at ${at}. Take the time to reset your mind.`,
    followup: "Already wrote today's poem? Log your progress on the app.",
  },
  art: {
    name: "art", community: "art", sub: "Sketching",
    // Shared check-ins land in the subtopic that fits the medium (details.medium).
    subFor: (d) => d?.medium === "Digital" ? "Digital Art"
      : ["Watercolor", "Gouache", "Acrylic", "Oil"].includes(d?.medium) ? "Painting" : "Sketching",
    reminder: (at) => `Start creating at ${at}. What's on your mind today?`,
    followup: "Already made today's piece? Or at least a rough draft of it?Log it on the app.",
  },
  reading: {
    name: "reading", community: "reading", sub: "Reading More Often",
    reminder: (at) => `Reading time at ${at}. Which book is on deck?`,
    followup: "Already read today? Log the pages you read on the app.",
  },
  leetcode: {
    name: "LeetCode",
    reminder: (at) => `LeetCode at ${at}. Pick your problem now so you can start on time.`,
    followup: "Did you solve today's LeetCode problem? Log it with your submission.",
  },
};

export const isHabit = (id) => Object.hasOwn(HABITS, id);

/* ---------- Time helpers ---------- */

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function isTimeZone(tz) {
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch { return false; }
}

// The current local date ("YYYY-MM-DD"), weekday (0 = Sun) and minutes since midnight in `tz`.
export function localNow(tz, now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
    weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(now).map((x) => [x.type, x.value]));
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    dow: WEEKDAYS.indexOf(p.weekday),
    minutes: Number(p.hour) * 60 + Number(p.minute),
  };
}

// "08:00" or "08:00:00" → 480
export const toMinutes = (t) => { const [h, m] = String(t).split(":").map(Number); return h * 60 + m; };

// 480 → "8:00 AM"
export function fmtClock(min) {
  const h = Math.floor(min / 60) % 24, m = min % 60;
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

export function fmtDays(days) {
  const s = [...days].sort().join("");
  if (s === "0123456") return "every day";
  if (s === "12345") return "weekdays";
  if (s === "06") return "weekends";
  return [...days].sort().map((d) => WEEKDAYS[d]).join(", ");
}
