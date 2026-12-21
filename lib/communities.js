// Server-side copy of the communities: id → subtopics. The UI's list is SKILLS in
// stream-platform/skills.js; keep the ids and subs in sync.
import { HABITS } from "./habits.js";

export const COMMUNITIES = {
  writing: ["Creative Writing", "Professional Writing", "Storytelling"],
  art: ["Sketching", "Painting", "Digital Art"],
  cooking: ["Preparing Meals", "Learning Recipes", "Baking"],
  // speaking: ["Presenting", "Speaking Confidently"],
  "owner-challenge": ["Skill Building", "Entrepreneurship", "Personal Growth"],
  instrument: ["Guitar", "Piano", "Drums"],
  language: ["Spanish", "French", "Japanese", "Other Languages"],
  reading: ["Reading Faster", "Comprehension", "Reading More Often"],
  fitness: ["Running", "Weightlifting", "Flexibility"],
  photography: ["Taking Photos", "Editing Photos"],
  dancing: ["Learning Routines", "Rhythm", "Technique"],
};

// Communities with daily challenges (lib/challenges.js), as named in emails and reminder settings.
export const CHALLENGE_NAMES = {
  writing: "Writing",
  art: "Drawing / Art",
  // speaking: "Public Speaking",
  "owner-challenge": "Owner's Challenge",
};

export const isCommunity = (id) => Object.hasOwn(COMMUNITIES, id);

// A stable avatar color per account, so other members don't see account ids.
export const hueFor = (id) => [...String(id)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);

// Where a habit's check-ins are shared: the commitment's choice (habit_commitment.community:
// "none" = private, null = the habit's default). `details`: the check-in's, for habits whose
// subtopic depends on them (subFor). Returns { skill, sub } or null.
export function shareTarget(habit, choice, details) {
  // An explicit choice can point to a retired community. Keep those check-ins private.
  if (choice && !isCommunity(choice)) return null;
  const h = HABITS[habit];
  const skill = choice || h?.community;
  if (!skill || !isCommunity(skill)) return null;
  const subs = COMMUNITIES[skill];
  if (h?.community !== skill) return { skill, sub: subs[0] };
  const sub = h.subFor?.(details) ?? h.sub;
  return { skill, sub: subs.includes(sub) ? sub : subs[0] };
}
