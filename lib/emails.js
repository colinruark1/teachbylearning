// The words in every email the site sends automatically. Edit this file to change what they say.
//
// HOW TO EDIT
//   • Change the text between the quotes or backticks. Keep the backticks around text with ${…} in it.
//   • ${…} is filled in for each member, e.g. ${time} becomes "9:30 PM". Move it or delete it, but
//     don't change what's inside it.
//   • `body` is the email from top to bottom. Add, remove or reorder lines; each ends with a comma:
//         paragraph("Some text.")              a normal paragraph
//         heading("Some text")                 larger, bold
//         quote("You said:", "Some text")      a label, then the text in italics and quote marks
//         button("Label", link)                a button
//
// Colors, fonts and layout: lib/email-layout.js.
// Who gets each email, and when: lib/reminders.js.
import { HABITS, fmtClock } from "./habits.js";
import { CHALLENGE_NAMES } from "./communities.js";
import { paragraph, heading, quote, button, buildEmail, buildReminder, siteLink } from "./email-layout.js";

/* ==================== The first and last lines of emails 1 to 3 ==================== */

const GREETING = (firstName) => `Hey ${firstName},`;
const GREETING_WITHOUT_NAME = "Hey there,";             // if they have no display name
const CLOSING = "You got this!\nWhatIfThatsThePoint.com";     // \n starts a new line

/* ==================== 1. Before a session ==================== */

export function commitmentEmail(commitment, startMinutes) {
  const habit = HABITS[commitment.habit];
  const time = fmtClock(startMinutes);            // "9:30 PM"
  const habitName = capitalize(habit.name);       // "Poetry", "The gym"
  const habitReminder = habit.reminder(time);     // "Poetry at 9:30 PM. Got a pen…" Edit in lib/habits.js (WhatsApp uses it too)
  const theirWords = commitment.statement;        // the commitment they wrote

  return buildReminder(commitment.user_id, {
    subject: `${habitName} at ${time}`,
    body: [
      greeting(commitment.member_name),
      paragraph(habitReminder),
      quote("You said:", theirWords),
      paragraph("When you're done, log it so it counts toward your streak."),
      button("Log it", logLink(commitment)),
      paragraph(CLOSING),
    ],
    footer: FOOTER,
  });
}

/* ==================== 2. Two hours after the start time, if they haven't logged it ==================== */

export function followupEmail(commitment) {
  const habit = HABITS[commitment.habit];
  const habitFollowup = habit.followup;           // "Did you write today's poem? Even a…" Edit in lib/habits.js (WhatsApp uses it too)
  const habitQuestion = firstQuestion(habitFollowup); // just "Did you write today's poem?"
  const theirWords = commitment.statement;        // the commitment they wrote

  return buildReminder(commitment.user_id, {
    subject: habitQuestion,
    body: [
      greeting(commitment.member_name),
      paragraph(habitFollowup),
      quote("You said:", theirWords),
      button("Log it", logLink(commitment)),
      paragraph(CLOSING),
    ],
    footer: FOOTER,
  });
}

/* ==================== 3. Daily challenges they haven't done yet ==================== */

export function challengeEmail(userId, memberName, challenges) {
  const count = challenges.length;
  const first = challenges[0];
  const community = CHALLENGE_NAMES[first?.skill];
  const label = first?.skill === "owner-challenge" ? community : `${community} challenge`;

  return buildReminder(userId, {
    subject: count === 1
      ? `Today's ${label}: ${first.title}`
      : `Your ${count} daily challenges for today`,

    body: [
      greeting(memberName),
      ...challenges.flatMap(oneChallenge),
      paragraph(CLOSING),
    ],
    footer: FOOTER,
  });
}

// Repeats for each challenge. Admins write the title and description on the dashboard.
function oneChallenge(challenge) {
  const community = CHALLENGE_NAMES[challenge.skill];   // "Writing"
  const title = challenge.title;
  const description = challenge.body;                   // left out of the email when empty
  const minutes = challenge.steps.reduce((sum, step) => sum + step.minutes, 0);

  return [
    heading(`${community}: ${title}`),
    paragraph(description),
    paragraph(`About ${minutes} minutes.`),
    button("Start the challenge", challengeLink(challenge)),
  ];
}

/* ==================== 4. "Confirm your email", sent when they first turn reminders on ==================== */

// Sign-up doesn't check addresses, so this may reach someone who never asked for it. Keep the footer,
// and don't add the member's name: anyone can sign up with any name and someone else's address.
export function confirmEmail(confirmLink) {
  return buildEmail({
    subject: "Confirm your email for reminders",
    body: [
      paragraph("Want WhatIfThatsThePoint.com to send habit reminders to this address? Confirm below to start getting emails."),
      button("Confirm my email", confirmLink),
      paragraph("The link works for 24 hours"),
    ],
    footer: "If you didn't ask for this, ignore it and you won't get any reminders.",
  });
}

/* ==================== The small print under emails 1 to 3 ==================== */

const FOOTER = {
  reason: "You turned on email reminders in WhatIfThatsThePoint.com.",
  settingsLabel: "Change them",       // links to Settings
  unsubscribeLabel: "Unsubscribe and cancel",    // turns off all their reminder emails and stops the monthly payment
};

/* ==================== Helpers: no wording below here ==================== */

function greeting(memberName) {
  const firstName = String(memberName ?? "").trim().split(/\s+/)[0];
  return paragraph(firstName ? GREETING(firstName) : GREETING_WITHOUT_NAME);
}
const logLink = (commitment) => siteLink(`/stream-platform/today.html?habit=${commitment.habit}`);
const challengeLink = (challenge) => siteLink(`/stream-platform/communities.html#challenge=${challenge.skill}`);
const capitalize = (text) => text[0].toUpperCase() + text.slice(1);
const firstQuestion = (text) => (text.includes("?") ? text.slice(0, text.indexOf("?") + 1) : text);
