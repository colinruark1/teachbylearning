// The "Learn a Language" demo script (stream-platform/language.html). The conversation is
// written in spanish_practice.md at the repo root, so it can be edited without touching code.
// Served only to canSeeLanguageDemo accounts (lib/admin.js) by GET /api/me/demo/spanish.
// vercel.json's includeFiles ships the markdown file with the api/me function.
//
// Markdown shape:
//   # Title
//   **Scenario:** one line
//   ## Conversation
//   **AI Tutor:** text…        a turn; lines up to the next **AI Tutor:**/**User:** belong to it
//   **User:** text…
//   > **Quick correction**      a blockquote in a tutor turn becomes a correction card:
//   > Incorrect: …             Incorrect / Correct lines, the rest is the explanation
//   > Correct: …
//   ## Any other heading       ends the conversation
// Text keeps its **bold** and *italic* markers; the page escapes it and renders those two.
import { readFile } from "node:fs/promises";

const SCRIPT = new URL("../spanish_practice.md", import.meta.url);

export async function spanishScript() {
  const md = (await readFile(SCRIPT, "utf8")).replace(/\r\n?/g, "\n");
  const title = md.match(/^# (.+)$/m)?.[1].trim() || "Conversation practice";
  const scenario = md.match(/^\*\*Scenario:\*\*\s*(.+)$/m)?.[1].trim() || "";
  const conversation = md.split(/^## Conversation[^\n]*$/m)[1]?.split(/^## /m)[0] || "";

  const turns = [];
  for (const line of conversation.split("\n")) {
    const m = line.match(/^\*\*(AI Tutor|User):\*\*\s*(.*)$/);
    if (m) turns.push({ who: m[1] === "User" ? "user" : "ai", lines: [m[2]] });
    else turns.at(-1)?.lines.push(line);
  }
  return {
    title,
    scenario,
    turns: turns.map(({ who, lines }) =>
      who === "user" ? { who, text: lines.join(" ").replace(/\s+/g, " ").trim() } : { who, blocks: toBlocks(lines) }),
  };
}

// A tutor turn's lines → paragraphs ({ type: "p", text }) and correction cards.
function toBlocks(lines) {
  const out = [];
  let para = [];
  let quote = null;
  const endPara = () => { if (para.length) out.push({ type: "p", text: para.join(" ") }); para = []; };
  const endQuote = () => { if (quote) out.push(correction(quote)); quote = null; };
  for (const raw of lines) {
    const line = raw.trim();
    if (line.startsWith(">")) {
      endPara();
      (quote ??= []).push(line.replace(/^>\s?/, ""));
      continue;
    }
    endQuote();
    if (line) para.push(line);
    else endPara();
  }
  endPara();
  endQuote();
  return out;
}

function correction(lines) {
  const c = { type: "correction", title: "", incorrect: "", correct: "", note: "" };
  const note = [];
  for (const line of lines.map((l) => l.trim()).filter(Boolean)) {
    let m;
    if (!c.title && (m = line.match(/^\*\*(.+)\*\*$/))) c.title = m[1];
    else if ((m = line.match(/^Incorrect:\s*(.*)$/i))) c.incorrect = m[1];
    else if ((m = line.match(/^Correct:\s*(.*)$/i))) c.correct = m[1];
    else note.push(line);
  }
  c.note = note.join(" ");
  return c;
}
