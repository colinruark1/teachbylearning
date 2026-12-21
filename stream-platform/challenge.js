// Daily challenges on the Communities page. Admins write them (admin.js); the server side is
// api/communities.js (`challenges`) + lib/challenges.js.
//
//   the card          at the top of a community: today's challenge and "Start the Challenge"
//                     Owner's Challenge is also featured on the activity and browse views
//   the Daily challenge tab   everyone's responses (#skill=<id>&tab=challenge)
//   #challenge=<skill>        doing the challenge, in three phases:
//       before   what you already know, or any thoughts before starting
//       work     one countdown per timed section, with bullets for questions and ideas
//       finish   upload or write up the work, pick who sees it, submit
//
// Submitting always adds a check-in (habit credit), whoever can see the response.
// A run is saved in this browser as you go (text, bullets, timers), so a refresh or a detour
// doesn't lose it. Attached photos and videos aren't: they live in communities.js `draft`, and the
// voice recording in `rec` and `recording` below.
//
// Loaded before communities.js, and calls its helpers ($, esc, view, render, toast,
// communityApi, …) only once the page runs, like groups.js.

let challenges = {};       // community id → { title, body, steps: [{ text, minutes, record? }] } for challengeDay
let challengeDay = null;   // the local date they were loaded for
let challengeInfo = { done: {}, credit: {}, video: false, userId: null }; // rest of GET challenges
let challengeError = "";
let run = null;            // the run on screen (see newRun)
let runTicker = null;

const OWNER_CHALLENGE_ID = "owner-challenge";
const MAX_VIDEO_MB = 50;
const VIDEO_TYPES = { mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime", webm: "video/webm" };
const PHOTO_ACCEPT = "image/*,.heic,.heif";
const VIDEO_ACCEPT = `${Object.values(VIDEO_TYPES).join(",")},.mp4,.m4v,.mov,.webm`;

function localDay(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// Loads today's challenges, once per local day. Fills in only the challenge card, so a
// half-written post isn't lost. On failure the next visit retries.
async function loadChallenges() {
  const day = localDay();
  if (challengeDay === day) return;
  challengeDay = day;
  challenges = {};
  challengeError = "";
  try {
    const { challenges: list, ...info } = await communityApi(`challenges?day=${day}`);
    if (challengeDay !== day) return;
    challenges = list;
    challengeInfo = info;
  } catch (e) {
    if (challengeDay === day) challengeDay = null;
    challengeError = e.message;
    console.error("challenges:", e.message);
  }
  if (view.mode === "challenge") return renderChallenge();
  refreshChallengeCard();
}

function challengeSlotHTML(s, featured = false) {
  return `<div id="challengeSlot" data-skill="${s.id}"${featured ? " data-featured" : ""}>${challengeHTML(s, featured)}</div>`;
}

function refreshChallengeCard() {
  const slot = $("#challengeSlot");
  if (slot) slot.innerHTML = challengeHTML(skillById(slot.dataset.skill), slot.hasAttribute("data-featured"));
}

const challengeHref = (id) => `#challenge=${encodeURIComponent(id)}`;
const totalMinutes = (steps) => steps.reduce((n, s) => n + s.minutes, 0);
const timeTag = (m) => `<span class="time-tag">${ICONS.clock}${m < 60 ? `${m} min` : fmtMinutes(m)}</span>`;
const sectionList = (steps) =>
  `<ol class="run-plan">${steps.map((s) => `<li>${timeTag(s.minutes)}<span>${esc(s.text)}</span></li>`).join("")}</ol>`;

function challengeHTML(s, featured) {
  const owner = s.id === OWNER_CHALLENGE_ID;
  const c = challenges[s.id];
  if (!c && !owner) return "";

  let action = "";
  if (c) {
    const done = challengeInfo.done[s.id];
    const saved = done ? null : savedRun(s.id);
    const started = saved?.day === challengeDay && saved.phase !== "before";
    action = done
      ? `<a class="btn btn--secondary challenge__go" href="#post=${done}">Done ✓ See your response</a>`
      : `<a class="btn btn--primary challenge__go" href="${challengeHref(s.id)}">${started ? "Continue the Challenge" : "Start the Challenge"}</a>`;
  } else if (featured) {
    action = `<a class="btn btn--secondary challenge__go" href="${skillHref(s.id)}">Visit the community</a>`;
  }

  const empty = challengeDay && challengeInfo.userId && !challengeError;
  return `<section class="challenge${featured ? " challenge--featured" : ""}" ${featured || c ? 'aria-labelledby="challengeTitle"' : 'aria-label="Daily challenge"'}>
    <div class="challenge__text">
      ${featured ? `<h2 class="challenge__name" id="challengeTitle">${esc(s.name)}</h2>` : ""}
      ${c ? `<p class="challenge__label">Today's challenge ${timeTag(totalMinutes(c.steps))}</p>
        ${featured ? `<h3 class="challenge__title">${esc(c.title)}</h3>` : `<h2 class="challenge__title" id="challengeTitle">${esc(c.title)}</h2>`}
        ${c.body ? `<p class="challenge__body">${esc(c.body)}</p>` : ""}`
        : `${featured ? `<p class="challenge__body">${esc(s.blurb)}</p>` : ""}
           ${empty ? `<p class="muted">No challenge has been posted for today.</p>` : ""}`}
      <a class="link-btn challenge__email" href="settings.html#email-reminders">${owner ? "Get Owner's Challenge by email" : "Get daily challenges by email"}</a>
    </div>
    ${action}
  </section>`;
}

// ---------- The Daily challenge tab: responses, grouped by challenge, newest first ----------
function dayTitle(day) {
  if (day === localDay()) return "Today";
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
}

function challengeTabHTML(s, posts) {
  const byDay = new Map();
  for (const p of posts) {
    if (!byDay.has(p.challenge.day)) byDay.set(p.challenge.day, []);
    byDay.get(p.challenge.day).push(p);
  }
  if (!byDay.size) {
    return `<p class="empty">No responses yet. ${challenges[s.id] ? "Take today's challenge and be the first!" : "Check back when the next challenge is up."}</p>`;
  }
  return [...byDay].sort(([a], [b]) => b.localeCompare(a)).map(([day, list]) => `
    <section class="challenge-day-group">
      <h2 class="shelf__title">${dayTitle(day)}: ${esc(list[0].challenge.title)}</h2>
      <div class="feed">${list.sort((a, b) => b.t - a.t).map((p) => postCard(p, false)).join("")}</div>
    </section>`).join("");
}

function challengePromptHTML(challenge) {
  return `<details class="challenge-notes">
    <summary>Daily challenge: ${esc(challenge.title)}</summary>
    ${challenge.day ? `<p class="muted">${esc(challenge.day)}</p>` : ""}
    ${challenge.details ? `<p>${esc(challenge.details)}</p>` : ""}
    ${challenge.steps?.length ? sectionList(challenge.steps) : ""}
  </details>`;
}

// Shared notes are open on the post. Private notes are only available to the author.
function challengeNotesHTML(p) {
  const c = p.challenge;
  const list = (title, items) => items.length ? `<h4>${title}</h4><ul>${items.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : "";
  const notes = `${c.before ? `<h4>Before starting</h4><p>${esc(c.before)}</p>` : ""}${list("Questions that came to mind", c.questions)}${list("Ideas", c.ideas)}`;
  if (!notes) return "";
  return `<details class="challenge-notes" ${c.shareNotes ? "open" : ""}><summary>Challenge notes${p.mine && !c.shareNotes ? " (only you see these)" : ""}</summary>${notes}</details>`;
}

// ---------- A run: its state, saved in this browser ----------
const runKey = (skillId) => `tbl.challenge.${challengeInfo.userId}.${skillId}`;

function savedRun(skillId) {
  if (!challengeInfo.userId) return null;
  if (run?.skill === skillId) return run;
  try { return JSON.parse(localStorage.getItem(runKey(skillId))); } catch { return null; }
}
function saveRun() {
  run.at = Date.now();
  try { localStorage.setItem(runKey(run.skill), JSON.stringify(run)); } catch { /* full or private mode: kept in memory */ }
}
function dropRun(skillId) {
  if (run?.skill === skillId) run = null;
  try { localStorage.removeItem(runKey(skillId)); } catch { /* private mode */ }
}

// The challenge is copied in, so an edit by an admin doesn't move the goalposts mid-run.
// left/total: ms per section. since: when the current section's clock last started, null = paused.
function newRun(skillId) {
  const c = challenges[skillId];
  const ms = c.steps.map((s) => s.minutes * 60000);
  return {
    skill: skillId, day: challengeDay, title: c.title, details: c.body, steps: c.steps,
    phase: "before", step: 0, left: ms, total: [...ms], since: null, warned: -1,
    before: "", questions: [""], ideas: [""], work: "", shareNotes: true, habit: null, audience: null,
  };
}

// The saved run if it's still good, else a fresh one for today's challenge. One that was under
// way at midnight can still be finished.
function openRun(skillId) {
  const saved = savedRun(skillId);
  const c = challenges[skillId];
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  if (saved?.steps) {
    const underWay = saved.phase !== "before";
    if (underWay && saved.day === challengeDay && !challengeInfo.done[skillId]) return saved;
    if (underWay && saved.day === localDay(yesterday) && Date.now() - saved.at < 12 * HOUR) return saved;
    if (!underWay && saved.day === challengeDay && c) return { ...newRun(skillId), before: saved.before };
  }
  return c && !challengeInfo.done[skillId] ? newRun(skillId) : null;
}

const leftMs = (i = run.step) => run.left[i] - (run.since && i === run.step ? Date.now() - run.since : 0);
const spentMinutes = () => Math.max(1, Math.round(run.total.reduce((n, t, i) => n + t - Math.max(0, leftMs(i)), 0) / 60000));
const clock = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

function stopClock() {
  run.left[run.step] = Math.max(0, leftMs());
  run.since = null;
}
function goToStep(i) {
  stopRecording();
  if (run.since) stopClock();
  run.phase = i < run.steps.length ? "work" : "finish";
  run.step = Math.min(i, run.steps.length - 1);
  if (run.phase === "work") run.since = Date.now();
  saveRun();
  renderChallenge({ focus: true });
}

// ---------- Voice recording (communities with `challengeAudio`) ----------
// Recorded in the browser at a low speech bitrate, so it's small enough to send through our API
// with the rest of the response. Leaving the recording section stops and keeps the take.
const MAX_REC_SEC = 10 * 60;
const MAX_REC_BYTES = 2_900_000; // a little under MAX_AUDIO_BYTES in lib/http.js
// MP4 first: every browser plays it. Firefox only records WebM.
const REC_TYPES = ["audio/mp4;codecs=mp4a.40.2", "audio/mp4", "audio/webm;codecs=opus", "audio/webm"];
let rec = null;       // in progress: { recorder, stream, chunks, bytes, startedAt }
let recording = null; // finished: { blob, src, sec }

const canRecord = () => Boolean(window.MediaRecorder && navigator.mediaDevices?.getUserMedia);
const recSec = () => Math.round((Date.now() - rec.startedAt) / 1000);
const recordingStep = () => run.steps.findIndex((step) => step.record === true);
const inRecordingPhase = () => {
  const step = recordingStep();
  return step === -1 ? run.phase === "finish" : run.phase === "work" && run.step === step;
};

function audioHTML(src, sec) {
  return `<div class="audio"><audio src="${esc(src)}" controls preload="none"></audio>${sec ? `<span class="muted">${clock(sec * 1000)}</span>` : ""}</div>`;
}

function recorderHTML() {
  if (!inRecordingPhase()) {
    if (rec) return `<p class="muted">Saving your recording…</p>`;
    if (recording) return audioHTML(recording.src, recording.sec);
    return `<p class="muted">You can record in section ${recordingStep() + 1}.</p>`;
  }
  if (!canRecord()) return `<p class="muted">This browser can't record audio. Try the latest Chrome, Safari, Edge or Firefox.</p>`;
  if (rec) {
    return `<div class="recorder__row"><span class="recorder__live"><span class="live-dot"></span> Recording <b id="recClock">${clock(recSec() * 1000)}</b></span>
      <button type="button" class="btn btn--primary" data-challenge="rec-stop">Stop recording</button></div>`;
  }
  if (recording) {
    return `${audioHTML(recording.src, recording.sec)}
      <div class="recorder__row"><button type="button" class="btn btn--secondary" data-challenge="rec-start">Record again</button>
        <button type="button" class="link-btn" data-challenge="rec-remove">Remove</button></div>`;
  }
  return `<div class="recorder__row"><button type="button" class="btn btn--secondary" data-challenge="rec-start">Start recording</button>
    <span class="muted">Up to ${MAX_REC_SEC / 60} minutes. It stays in this tab until you submit.</span></div>`;
}
const recorderPanel = (s) => s.challengeAudio
  ? `<section class="panel run__panel"><h3 class="run-notes__title">${inRecordingPhase() ? "Record yourself" : "Your recording"}</h3><div class="recorder" id="recorderSlot">${recorderHTML()}</div></section>` : "";
function refreshRecorder() {
  const el = $("#recorderSlot");
  if (el) el.innerHTML = recorderHTML();
}

let micPending = false;
async function startRecording() {
  if (rec || micPending || !inRecordingPhase()) return;
  if (recording && !confirm("Record again? This replaces your current recording.")) return;
  const startedRun = run;
  micPending = true;
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
  } catch (ex) {
    return toast(ex.name === "NotAllowedError" ? "Allow microphone access in your browser to record." : "Couldn't find a microphone to record with.");
  } finally {
    micPending = false;
  }
  const release = () => stream.getTracks().forEach((t) => t.stop());
  if (view.mode !== "challenge" || !view.skill.challengeAudio || run !== startedRun || !inRecordingPhase()) return release();
  const mimeType = REC_TYPES.find((t) => MediaRecorder.isTypeSupported(t));
  const r = { stream, chunks: [], bytes: 0, startedAt: Date.now() };
  try {
    r.recorder = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 32000 });
    r.recorder.ondataavailable = (e) => {
      r.chunks.push(e.data);
      r.bytes += e.data.size;
      // Browsers treat the bitrate as a hint, so watch the real size too.
      if (rec === r && (r.bytes > MAX_REC_BYTES - 100_000 || recSec() >= MAX_REC_SEC)) {
        stopRecording();
        toast("That's the longest recording we can save, so we stopped it there.");
      }
    };
    // Also runs when the browser ends it: the mic was unplugged, or the phone took a call.
    r.recorder.onstop = () => {
      release();
      if (rec !== r) return; // discarded
      const sec = recSec();
      rec = null;
      const blob = new Blob(r.chunks, { type: r.recorder.mimeType.split(";")[0] });
      if (blob.size) {
        if (recording) URL.revokeObjectURL(recording.src);
        recording = { blob, sec, src: URL.createObjectURL(blob) };
      } else toast("Nothing was recorded. Try again.");
      refreshRecorder();
    };
    r.recorder.start(1000);
  } catch (ex) {
    release();
    console.error("recorder:", ex);
    return toast("This browser couldn't start recording.");
  }
  rec = r;
  refreshRecorder();
  const ticker = setInterval(() => {
    if (rec !== r) return clearInterval(ticker);
    const el = $("#recClock");
    if (el) el.textContent = clock(recSec() * 1000);
  }, 500);
}
function stopRecording() {
  if (rec?.recorder.state !== "inactive") rec?.recorder.stop();
}
// Drops any recording (called by resetDraft in communities.js).
function discardRecording() {
  const r = rec;
  rec = null;
  if (r && r.recorder.state !== "inactive") r.recorder.stop();
  if (recording) URL.revokeObjectURL(recording.src);
  recording = null;
}

const blobToDataUrl = (blob) => new Promise((resolve, reject) => {
  const fr = new FileReader();
  fr.onload = () => resolve(fr.result);
  fr.onerror = () => reject(new Error("Couldn't read your recording. Try recording it again."));
  fr.readAsDataURL(blob);
});

// ---------- The run page ----------
// With { focus }, moves focus to the new phase's heading so keyboard and screen-reader users follow.
function renderChallenge({ focus = false } = {}) {
  const s = view.skill;
  // Background loads finishing mustn't interrupt someone typing: everything here is drawn from `run`.
  if (!focus && run?.skill === s.id && document.activeElement?.closest?.(".run")) return;
  document.title = `Daily challenge · ${s.name}`;
  const page = (html) => {
    main.innerHTML = `<a class="back-link" href="${skillHref(s.id, { tab: "challenge" }).slice("communities.html".length)}">← ${esc(s.name)}</a>${html}`;
  };
  if (challengeDay === null || !challengeInfo.userId) {
    return page(`<p class="empty run-empty">${challengeError ? esc(challengeError) : "Loading…"}</p>`);
  }
  run = openRun(s.id);
  if (!run) {
    const done = challengeInfo.done[s.id];
    return page(`<p class="empty run-empty">${done
      ? `You've finished today's challenge. <a class="link-btn" href="#post=${done}">See your response</a>`
      : "There's no challenge here today. Check back tomorrow."}</p>`);
  }
  page(`<article class="run" data-phase="${run.phase}">
    <header class="run__head">
      <p class="challenge__label">Daily challenge · ${esc(s.name)} ${timeTag(totalMinutes(run.steps))}</p>
      <h1 class="run__title">${esc(run.title)}</h1>
      ${run.details ? `<p class="challenge__body">${esc(run.details)}</p>` : ""}
      ${run.day !== challengeDay ? `<p class="muted">You started this one yesterday. Finish it now, or start over for today's.</p>` : ""}
    </header>
    ${run.phase === "before" ? beforeHTML() : run.phase === "work" ? workHTML(s) : finishHTML(s)}
  </article>`);
  if (focus) {
    window.scrollTo(0, 0);
    main.querySelector(".run__step")?.focus({ preventScroll: true });
  }
  clearInterval(runTicker);
  if (run.phase === "work") {
    tickRun();
    runTicker = setInterval(tickRun, 500);
  }
}

const runHeading = (text) => `<h2 class="run__step" tabindex="-1">${text}</h2>`;

function beforeHTML() {
  return `<section class="panel run__panel">
      ${runHeading("Before you begin")}
      <label class="form-field"><span>What do you already know about this? Any thoughts before you start?</span>
        <textarea class="field" data-run="before" rows="5" maxlength="4000" placeholder="A few sentences is plenty.">${esc(run.before)}</textarea></label>
    </section>
    <section class="panel run__panel">
      <h2 class="panel__title">What you'll do</h2>
      ${sectionList(run.steps)}
    </section>
    <div class="run__bar"><span class="muted">The first timer starts right away.</span>
      <button type="button" class="btn btn--primary" data-challenge="begin">Start the timer</button></div>`;
}

const NOTE_BOXES = [
  ["questions", "What questions came to mind when working on this project?"],
  ["ideas", "What ideas come to mind?"],
];
const bulletHTML = (key, text, i) => `<li><input class="field" data-bullet="${key}" data-i="${i}" maxlength="300"
  autocomplete="off" enterkeyhint="next" value="${esc(text)}" aria-label="${key === "questions" ? "Question" : "Idea"} ${i + 1}" /></li>`;
const notesHTML = () => `<div class="run-notes">${NOTE_BOXES.map(([key, label]) => `
  <section class="panel">
    <h3 class="run-notes__title">${label}</h3>
    <ul class="run-bullets" data-bullets="${key}">${run[key].map((t, i) => bulletHTML(key, t, i)).join("")}</ul>
    <button type="button" class="link-btn" data-challenge="add-bullet" data-key="${key}">+ Add a bullet</button>
  </section>`).join("")}</div>`;

const workField = (s, label) => `<label class="form-field"><span>${label}</span>
  <textarea class="field" data-run="work" rows="${s.challengeMedia ? 4 : 10}" maxlength="10000">${esc(run.work)}</textarea></label>`;

function workHTML(s) {
  const n = run.steps.length;
  const step = run.steps[run.step];
  return `<section class="panel run__panel run-timer">
      <ol class="run-dots" aria-hidden="true">${run.steps.map((x, i) =>
        `<li class="${i < run.step ? "is-done" : i === run.step ? "is-now" : ""}">${timeTag(x.minutes)}</li>`).join("")}</ol>
      ${runHeading(`<span class="muted">Section ${run.step + 1} of ${n}</span> ${esc(step.text)}`)}
      <p class="run-clock" id="runClock" role="timer"></p>
      <div class="run-progress" aria-hidden="true"><span id="runFill"></span></div>
      <div class="run-timer__btns">
        ${run.step ? `<button type="button" class="btn btn--secondary" data-challenge="back">Back</button>` : ""}
        <button type="button" class="btn btn--secondary" data-challenge="pause" id="runPause"></button>
        <button type="button" class="btn btn--secondary" data-challenge="more">+5 min</button>
        <button type="button" class="btn" data-challenge="next" id="runNext"></button>
      </div>
    </section>
    ${inRecordingPhase() ? recorderPanel(s) : ""}
    ${s.challengeMedia ? "" : `<section class="panel run__panel">${workField(s, "Your work")}</section>`}
    ${notesHTML()}
    <div class="run__bar"><button type="button" class="link-btn" data-challenge="restart">Start over</button></div>`;
}

// Redraws only the clock and its buttons, so typing is never interrupted. When time runs out it
// says so and waits: the member decides when to move on.
function tickRun() {
  if (view.mode !== "challenge" || run?.phase !== "work" || !$("#runClock")) return clearInterval(runTicker);
  const left = leftMs();
  const up = left <= 0;
  const last = run.step === run.steps.length - 1;
  $("#runClock").textContent = up ? "Time's up" : clock(left);
  $("#runFill").style.width = `${Math.min(100, 100 - (Math.max(0, left) / run.total[run.step]) * 100)}%`;
  $("#runPause").textContent = run.since ? "Pause" : "Resume";
  $("#runPause").hidden = up;
  const next = $("#runNext");
  next.textContent = !up ? "Done Early?" : last ? "Finish up" : "Next section";
  next.classList.toggle("btn--primary", up);
  next.classList.toggle("btn--secondary", !up);
  $(".run-timer").classList.toggle("is-up", up);
  document.title = `${up ? "Time's up" : clock(left)} · ${run.title}`;
  if (up && run.warned !== run.step) {
    run.warned = run.step;
    saveRun();
    toast(last ? "Time's up! Finish up when you're ready." : "Time's up! Move on when you're ready.");
  }
}

function uploadHTML(s) {
  const video = challengeInfo.video;
  return `<section class="panel run__panel">
    <h3 class="run-notes__title">Upload your work</h3>
    <div class="attachments" id="attachments">${attachmentsHTML()}</div>
    <button type="button" class="btn btn--secondary run-upload" data-action="pick-media">${ICONS.media} ${video ? "Add photos or a video" : "Add photos"}</button>
    <ul class="run-formats muted">
      <li><b>Photos:</b> JPEG, PNG, WebP, GIF or HEIC, up to ${MAX_MEDIA}. iPhone HEIC photos are converted for you.</li>
      <li><b>Video:</b> ${video
        ? `one MP4, MOV or WebM file, up to ${MAX_VIDEO_MB} MB. It counts as one of your ${MAX_MEDIA} files.`
        : `uploads aren't available yet. ${s.challengeAudio ? "You can submit a voice recording instead." : "You can paste a link to your video below instead."}`}</li>
      <li>Files aren't saved until you submit, so add them last.</li>
    </ul>
    ${s.watermark ? Watermark.html() : ""}
  </section>`;
}

function finishHTML(s) {
  const groups = Audience.postable(s.id);
  const audience = Audience.valid(run.audience || Audience.recall(`challenge.${s.id}`), groups) || { visibility: "private", groups: [] };
  const credit = challengeInfo.credit[s.id] || [];
  run.habit ??= credit[0]?.habit ?? "";
  return `<form data-challenge-form>
    ${runHeading("Nice work. Wrap it up")}
    ${recorderPanel(s)}
    ${s.challengeMedia ? uploadHTML(s) : ""}
    <section class="panel run__panel">${workField(s, !s.challengeMedia ? "Your work" : `Say something about it (optional if you ${s.challengeAudio ? "record or upload something" : "upload a file"})`)}</section>
    ${notesHTML()}
    <section class="panel run__panel">
      ${Audience.html(audience, groups, s, { legend: "Who can see your response" })}
      <label class="run-check"><input type="checkbox" data-run="shareNotes" ${run.shareNotes ? "checked" : ""} />
        <span>Show my starting thoughts, questions and ideas to the people who can see it</span></label>
      ${credit.length
        ? `<label class="form-field"><span>Habit credit</span><select class="field" data-run="habit">
            ${credit.map((c) => `<option value="${esc(c.habit)}" ${run.habit === c.habit ? "selected" : ""}>Counts as today's ${esc(c.name)} check-in</option>`).join("")}
            <option value="" ${run.habit ? "" : "selected"}>Only counts toward my streak</option></select></label>`
        : `<p class="muted">You get habit credit either way: this counts toward your streak.</p>`}
    </section>
    <div class="run__bar">
      <button type="button" class="link-btn" data-challenge="restart">Start over</button>
      <span class="composer__spacer"></span>
      <button type="button" class="btn btn--secondary" data-challenge="back">Back to the timer</button>
      <button type="submit" class="btn btn--primary">Submit</button>
    </div>
  </form>`;
}

// ---------- Uploading ----------
// Adds a picked video to the draft (called by communities.js for files from its picker).
async function addChallengeVideo(f) {
  if (!challengeInfo.video) return toast("Video uploads aren't available yet. Add photos instead.");
  if (draft.media.some((m) => m.type === "video")) return toast("You can add one video.");
  const type = VIDEO_TYPES[f.name.split(".").pop().toLowerCase()] || (Object.values(VIDEO_TYPES).includes(f.type) ? f.type : null);
  if (!type) return toast("Videos can be MP4, MOV or WebM files.");
  if (f.size > MAX_VIDEO_MB * 1024 * 1024) return toast(`That video is ${Math.ceil(f.size / 1048576)} MB. Videos can be up to ${MAX_VIDEO_MB} MB, so try trimming it.`);
  const src = URL.createObjectURL(f);
  try {
    await checkVideo(src);
    draft.media.push({ type: "video", label: f.name, src, session: true, file: f, mime: type });
  } catch (ex) {
    URL.revokeObjectURL(src);
    toast(ex.message);
  }
}

// Sends the video straight to file storage (it's too big for our API). Resolves to its ref,
// which is kept so a failed submit doesn't upload it again.
async function uploadVideo(m, onProgress) {
  if (m.ref) return m.ref;
  const { url, ref } = await communityApi(`challenges/${run.skill}/video`, { method: "POST", body: { day: run.day, type: m.mime, size: m.file.size } });
  await new Promise((resolve, reject) => {
    const fail = () => reject(new Error("The video didn't upload. Check your connection and try again."));
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("content-type", m.mime);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => (xhr.status < 300 ? resolve() : fail());
    xhr.onerror = fail;
    xhr.send(m.file);
  });
  return (m.ref = ref);
}

async function submitRun(form) {
  const s = view.skill;
  const sent = run;
  const photos = draft.media.filter((m) => m.type === "image");
  const video = draft.media.find((m) => m.type === "video");
  if (rec) return toast("Stop your recording first, then submit.");
  if (micPending) return toast("Finish the microphone prompt first.");
  const audio = recording;
  if (!sent.work.trim() && !draft.media.length && !audio) return toast(s.challengeAudio ? "Record yourself, upload your work, or write something about it."
    : s.challengeMedia ? "Upload your work, or write something about it." : "Add your work before submitting.");
  const audience = Audience.read(form);
  const btn = form.querySelector("[type=submit]");
  const controls = [...form.querySelectorAll("button, input, select, textarea")].filter((x) => !x.disabled);
  controls.forEach((x) => { x.disabled = true; });
  btn.textContent = "Submitting…";
  try {
    const stamped = Boolean(s.watermark && Watermark.get().on);
    const images = await Promise.all(photos.map((m) => (stamped && m.clean ? Watermark.stamp(m.clean) : m.src)));
    const ref = video ? await uploadVideo(video, (pct) => { btn.textContent = `Uploading ${pct}%`; }) : null;
    btn.textContent = "Submitting…";
    const voice = audio ? await blobToDataUrl(audio.blob) : null;
    // Vercel rejects requests over 4.5 MB.
    if ((voice?.length || 0) + images.reduce((n, x) => n + x.length, 0) > 4_300_000) throw new Error("Your recording and photos are too big to send together. Remove a photo and try again.");
    const raw = await communityApi(`challenges/${s.id}`, {
      method: "POST",
      body: {
        audio: voice, audioSec: audio?.sec,
        day: sent.day, before: sent.before, questions: sent.questions, ideas: sent.ideas, shareNotes: sent.shareNotes,
        body: sent.work, minutes: spentMinutes(), habit: sent.habit, photos: images, video: ref, ...audience,
      },
    });
    const missed = stamped ? await saveOriginals(raw.id, photos.map((m) => m.clean)) : 0;
    shared.unshift(upsert(raw));
    if (sent.day === challengeDay) challengeInfo.done[s.id] = raw.id;
    Audience.remember(`challenge.${s.id}`, audience);
    dropRun(s.id);
    resetDraft();
    toast(`Challenge done! You got habit credit${audience.visibility === "private" && !audience.groups.length
      ? ", and only you can see your response." : `, and it's shared with ${Audience.where(audience, Audience.postable(s.id), s.name)}.`}${
      missed ? " An unwatermarked copy couldn't be saved." : ""}`);
    if (view.mode === "challenge" && view.skill === s) location.hash = skillHref(s.id, { tab: "challenge" }).split("#")[1];
  } catch (ex) {
    controls.forEach((x) => { x.disabled = false; });
    btn.textContent = "Submit";
    toast(ex.message);
  }
}

// ---------- Events ----------
const focusBullet = (key, i) => $(`[data-bullet="${key}"][data-i="${i}"]`)?.focus();
function drawBullets(key, focusAt) {
  $(`[data-bullets="${key}"]`).innerHTML = run[key].map((t, i) => bulletHTML(key, t, i)).join("");
  focusBullet(key, focusAt);
}
function addBullet(key, at) {
  if (run[key].length >= 20) return toast("That's the most bullets one box can hold.");
  run[key].splice(at, 0, "");
  saveRun();
  drawBullets(key, at);
}

document.addEventListener("click", (e) => {
  const el = e.target.closest(".run [data-challenge]");
  if (!el || !run) return;
  switch (el.dataset.challenge) {
    case "begin": goToStep(0); break;
    case "next": goToStep(run.step + 1); break;
    case "back": goToStep(run.phase === "finish" ? run.step : run.step - 1); break;
    case "pause":
      if (run.since) stopClock(); else run.since = Date.now();
      saveRun();
      tickRun();
      break;
    case "more": {
      const paused = !run.since && leftMs() > 0;
      stopClock();
      run.left[run.step] += 5 * 60000;
      run.total[run.step] += 5 * 60000;
      run.warned = -1;
      if (!paused) run.since = Date.now();
      saveRun();
      tickRun();
      break;
    }
    case "rec-start": startRecording(); break;
    case "rec-stop": stopRecording(); break;
    case "rec-remove":
      if (!confirm("Remove your recording?")) return;
      discardRecording();
      refreshRecorder();
      break;
    case "add-bullet": addBullet(el.dataset.key, run[el.dataset.key].length); break;
    case "restart":
      if (!confirm("Start over? This clears your timers and everything you've written.")) return;
      dropRun(view.skill.id);
      resetDraft();
      renderChallenge({ focus: true });
      break;
  }
});

document.addEventListener("input", (e) => {
  const el = e.target;
  if (!run || !el.closest(".run")) return;
  if (el.dataset.bullet) run[el.dataset.bullet][Number(el.dataset.i)] = el.value;
  else if (el.dataset.run) run[el.dataset.run] = el.type === "checkbox" ? el.checked : el.value;
  else if (el.closest("[data-audience]")) run.audience = Audience.read(el.closest("[data-audience]"));
  else return;
  saveRun();
});

// Bullets work like a list in a text editor: Enter adds one, Backspace in an empty one removes it.
document.addEventListener("keydown", (e) => {
  const key = e.target.dataset?.bullet;
  if (!key || !run || e.isComposing) return;
  const i = Number(e.target.dataset.i);
  if (e.key === "Enter") {
    e.preventDefault();
    if (e.target.value.trim()) addBullet(key, i + 1);
  } else if (e.key === "Backspace" && !e.target.value && run[key].length > 1) {
    e.preventDefault();
    run[key].splice(i, 1);
    saveRun();
    drawBullets(key, Math.max(0, i - 1));
  }
});

document.addEventListener("submit", (e) => {
  if (!e.target.matches("[data-challenge-form]")) return;
  e.preventDefault();
  submitRun(e.target);
});

// Attached files and recordings only live in this tab until they're submitted, so check before
// leaving the page or following a link to another part of it.
const unsent = () => view.mode === "challenge" && Boolean(draft.media.length || rec || recording);
window.addEventListener("beforeunload", (e) => { if (unsent()) e.preventDefault(); });
document.addEventListener("click", (e) => {
  const a = e.target.closest("a[href]");
  if (!a || a.target === "_blank" || a.pathname !== location.pathname || !unsent()) return;
  if (!confirm("Leave this challenge? Your recording and attached files will be lost. Everything you typed is saved.")) {
    e.preventDefault();
    e.stopPropagation();
  }
}, true);
