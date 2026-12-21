// Learn a Language demo (language.html): plays a scripted tutor conversation.
// The script comes from GET /api/me/demo/spanish (lib/language-demo.js, written in
// spanish_practice.md) and is served only to demo accounts. The page opens with the tutor's
// first line; each time you send a sentence, the tutor answers with its next scripted turn,
// whatever you typed. The script's own reply for that turn is offered as the placeholder.
const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
// Escaped text with the script's **bold** and *italic* markers.
const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/\*(.+?)\*/g, "<em>$1</em>");

const TYPING_MS = 900;
const log = $("#chatLog");
const form = $("#chatForm");
const input = $("#chatInput");
const send = $("#chatSend");
const hint = $("#chatHint");

let turns = [];
let next = 0; // index of the next turn to play

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("is-shown");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove("is-shown"), 3200);
}

function block(b) {
  if (b.type === "correction") {
    return `<aside class="correction">
      <p class="correction__title">${inline(b.title || "Quick correction")}</p>
      ${b.incorrect ? `<p class="correction__row correction__row--bad"><span>Incorrect</span> <s>${inline(b.incorrect)}</s></p>` : ""}
      ${b.correct ? `<p class="correction__row correction__row--ok"><span>Correct</span> ${inline(b.correct)}</p>` : ""}
      ${b.note ? `<p class="correction__note">${inline(b.note)}</p>` : ""}
    </aside>`;
  }
  return `<p>${inline(b.text)}</p>`;
}

function addMessage(who, html) {
  const li = document.createElement("li");
  li.className = `msg msg--${who}`;
  li.innerHTML = `<span class="msg__who">${who === "ai" ? "AI Tutor" : "You"}</span><div class="msg__bubble">${html}</div>`;
  log.append(li);
  li.scrollIntoView({ block: "end", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  return li;
}

// Plays tutor turns until it's the user's turn (or the script ends), then opens the input.
function playTutor() {
  while (turns[next]?.who === "ai") {
    addMessage("ai", turns[next].blocks.map(block).join(""));
    next++;
  }
  waitForUser();
}

function waitForUser() {
  const turn = turns[next];
  if (!turn) return finish();
  input.disabled = send.disabled = false;
  input.value = "";
  input.placeholder = `Try: ${turn.text}`;
  hint.textContent = "Reply in Spanish and press Enter.";
  input.focus();
}

function finish() {
  input.disabled = send.disabled = true;
  input.placeholder = "End of the conversation";
  hint.innerHTML = `That's the end of the demo. <button type="button" class="link-btn" id="restart">Start over</button>`;
  $("#restart").addEventListener("click", start);
}

function start() {
  log.innerHTML = "";
  next = 0;
  hint.textContent = "";
  playTutor();
}

form.addEventListener("submit", (e) => {
  e.preventDefault();
  const text = input.value.trim();
  if (!/\p{L}/u.test(text)) {
    hint.textContent = "Type a sentence first.";
    input.focus();
    return;
  }
  addMessage("user", esc(text));
  next++; // the user's scripted turn
  input.value = "";
  input.disabled = send.disabled = true;
  hint.textContent = "";
  const typing = addMessage("ai", `<span class="typing" aria-label="AI Tutor is typing"><i></i><i></i><i></i></span>`);
  setTimeout(() => { typing.remove(); playTutor(); }, TYPING_MS);
});

(async () => {
  try {
    const res = await fetch("/api/me/demo/spanish", { credentials: "same-origin" });
    if (res.status === 401 || res.status === 403) return location.replace(`/?next=${encodeURIComponent(location.pathname)}#login`);
    if (!res.ok) return location.replace("/stream-platform/today.html");
    const script = await res.json();
    turns = script.turns;
    $("#langTitle").textContent = script.title;
    $("#langScenario").textContent = script.scenario;
    document.title = `${script.title} · WhatIfThatsThePoint.com`;
    start();
  } catch {
    log.innerHTML = `<li class="muted chat__loading">Couldn't load the conversation. Check your connection and reload.</li>`;
    toast("Can't reach the server.");
  }
})();
