// Admin dashboard: daily challenges for the communities that have them, who pays for email reminders
// and the price, signed-up users with ways to reach them (email, phone), and the health of each
// API/integration. Data from /api/admin/overview, /challenges and /subscriptions (api/admin.js), admins only.

const $ = (sel, root = document) => root.querySelector(sel);

let data = { users: [], health: [] };
let compose = null; // { id, channel: "phone" | "email" } for the open composer
// Active messaging providers (from lib/messaging via /api/admin/overview).
const ch = () => data.messaging ?? { phone: { label: "phone" }, email: {} };

let toastTimer;
function toast(msg) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.add("is-shown");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("is-shown"), 3600);
}

async function adminApi(path, { method = "GET", body } = {}) {
  const res = await fetch(`/api/admin/${path}`, {
    method,
    credentials: "same-origin",
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => { throw new Error("Can't reach the server."); });
  const out = await res.json().catch(() => null);
  if (!res.ok) throw new Error(out?.message || `Request failed (${res.status})`);
  return out;
}

const DAY = 864e5;
const age = (t) => (t ? Date.now() - new Date(t).getTime() : Infinity);
function relTime(t) {
  if (!t) return "never";
  const m = Math.round(age(t) / 6e4);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  if (m < 48 * 60) return `${Math.round(m / 60)} h ago`;
  return `${Math.round(m / 1440)} days ago`;
}
const fmtDate = (t) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
// Inline `code` in server-written health text.
const codeify = (s) => esc(s).replace(/`([^`]+)`/g, "<code>$1</code>");

/* ---------- Summary ---------- */

function renderStats() {
  const u = data.users;
  const stats = [
    [u.length, "users"],
    [u.filter((x) => age(x.createdAt) < 7 * DAY).length, "new this week"],
    [u.filter((x) => x.onboardedAt).length, "finished onboarding"],
    [u.filter((x) => x.phoneVerifiedAt).length, "getting phone reminders"],
    [u.filter((x) => age(x.lastCheckinAt) < DAY).length, "logged in last 24 h"],
  ];
  $("#stats").innerHTML = stats.map(([n, l]) => `<li><b>${n}</b><span>${l}</span></li>`).join("");
}

/* ---------- Health ---------- */

const STATUS_LABEL = { ok: "Working", warn: "Needs attention", missing: "Not wired" };
const ORDER = { missing: 0, warn: 1, ok: 2 };

function renderHealth() {
  const list = [...data.health].sort((a, b) => ORDER[a.status] - ORDER[b.status]);
  const bad = list.filter((c) => c.status !== "ok").length;
  $("#healthSummary").textContent = bad ? `${bad} of ${list.length} need work` : "Everything is wired up.";
  $("#health").innerHTML = list.map((c) => `
    <li class="health__item health__item--${c.status}">
      <span class="health__dot" aria-hidden="true"></span>
      <div class="health__text">
        <p class="health__name">${esc(c.name)} <span class="health__status">${STATUS_LABEL[c.status]}</span></p>
        <p class="health__detail">${codeify(c.detail)}</p>
        ${c.fix ? `<p class="health__fix"><b>Fix:</b> ${codeify(c.fix)}</p>` : ""}
      </div>
    </li>`).join("");
}

/* ---------- Users ---------- */

function filtered() {
  const range = $("#rangeSel").value;
  const q = $("#searchInput").value.trim().toLowerCase();
  const qDigits = q.replace(/\D/g, "");
  return data.users.filter((u) =>
    (range === "all" || age(u.createdAt) < Number(range) * DAY) &&
    (!q || `${u.name} ${u.email}`.toLowerCase().includes(q) || (qDigits.length >= 3 && (u.phone || "").includes(qDigits))));
}

function contactCell(u) {
  const emailBtn = ch().email.configured
    ? ` <button type="button" class="link-btn" data-compose="email" data-user="${esc(u.id)}">Send email</button>` : "";
  const email = `<span class="contact"><a class="contact--email" href="mailto:${esc(u.email)}">${esc(u.email)}</a>${emailBtn}</span>`;
  let phone;
  if (u.phone && u.phoneVerifiedAt) {
    const label = ch().phone.label;
    const hours = ch().phone.replyWindowHours;
    // Channels like WhatsApp only allow free-form messages within N hours of the user's last message.
    const windowNote = !hours ? ""
      : `<span class="muted contact__window">${age(u.lastInboundAt) < hours * 36e5 - 10 * 6e4
        ? `${hours} h reply window open (last message ${relTime(u.lastInboundAt)})`
        : u.lastInboundAt ? "Reply window closed: sends as template" : "Hasn't messaged yet: sends as template"}</span>`;
    phone = `<span class="contact contact--phone">
        <a href="${esc(u.phoneLink || `sms:${u.phone}`)}" target="_blank" rel="noopener" title="Message on ${esc(label)}">${esc(fmtPhone(u.phone))}</a>
        <button type="button" class="link-btn" data-compose="phone" data-user="${esc(u.id)}">Message on ${esc(label)}</button>
      </span>${windowNote}`;
  } else if (u.phone) {
    phone = `<span class="contact muted">${esc(fmtPhone(u.phone))} · not verified</span>`;
  } else {
    phone = `<span class="contact muted">No phone</span>`;
  }
  return `${email}${phone}`;
}

const badge = (on, yes, no) => `<span class="pill ${on ? "pill--done" : "pill--rest"}">${on ? yes : no}</span>`;

function userRow(u) {
  const isNew = age(u.createdAt) < 7 * DAY;
  const habits = (u.habits || []).map((id) => {
    const h = habitById(id);
    return h ? `<span class="mini-habit" style="--hue:${h.hue}" title="${esc(h.name)}">${h.icon}<span>${esc(h.name)}</span></span>` : "";
  }).join("") || `<span class="muted">—</span>`;
  const isEmail = compose?.channel === "email";
  const composer = compose?.id === u.id ? `
    <tr class="compose-row"><td colspan="6">
      <form class="compose" data-user="${esc(u.id)}" data-channel="${compose.channel}">
        <span class="ob-label">${isEmail ? `Email ${esc(u.name || u.email)} at ${esc(u.email)}`
          : `Message ${esc(u.name || u.email)} on ${esc(ch().phone.label)} at ${esc(fmtPhone(u.phone))}`}</span>
        ${isEmail ? `<input class="field" name="subject" maxlength="200" placeholder="Subject" aria-label="Subject" />` : ""}
        <textarea class="field" name="message" rows="${isEmail ? 6 : 3}" maxlength="${isEmail ? 10000 : 1000}"
          aria-label="Message" placeholder="Hey! How's the streak going?"></textarea>
        <div class="compose__bar">
          <span class="muted">Sent via ${esc(isEmail ? ch().email.id : ch().phone.id)}.${!isEmail && ch().phone.replyWindowHours
            ? " Outside their reply window it goes out as your approved template." : ""}</span>
          <button type="button" class="btn btn--secondary" data-cancel>Cancel</button>
          <button type="submit" class="btn btn--primary">Send</button>
        </div>
      </form>
    </td></tr>` : "";
  return `
    <tr>
      <td data-label="User">
        <span class="user-cell"><b>${esc(u.name || "—")}</b>${isNew ? ' <span class="pill pill--new">New</span>' : ""}</span>
      </td>
      <td data-label="Contact"><div class="contact-cell">${contactCell(u)}</div></td>
      <td data-label="Signed up"><span title="${esc(new Date(u.createdAt).toLocaleString())}">${fmtDate(u.createdAt)}</span>
        <br /><span class="muted">${relTime(u.createdAt)}</span></td>
      <td data-label="Setup"><div class="badges">${badge(u.twoFactorEnabled, "2FA on", "2FA off")}${
        badge(u.onboardedAt, "Onboarded", "Not onboarded")}</div></td>
      <td data-label="Practicing"><div class="mini-habits">${habits}</div></td>
      <td data-label="Activity">${u.checkins} check-in${u.checkins === 1 ? "" : "s"}
        <br /><span class="muted">Last seen ${relTime(u.lastSeenAt)}</span></td>
    </tr>${composer}`;
}

function renderUsers() {
  const list = filtered();
  $("#usersTitle").textContent = `${$("#rangeSel").value === "all" ? "All users" : "New users"} (${list.length})`;
  $("#userRows").innerHTML = list.length
    ? list.map(userRow).join("")
    : `<tr><td colspan="6"><p class="empty">No users match.</p></td></tr>`;
  if (compose) $(`.compose[data-user="${CSS.escape(compose.id)}"] .field`)?.focus();
}

/* ---------- Daily challenges ---------- */

const CHALLENGE_SKILLS = SKILLS.filter((s) => s.challenges);
const challenges = new Map();       // "skill|day" → the saved challenge
const challengeDrafts = new Map();  // "skill|day" → { title, body, steps } typed but not saved
let challengeDay = localDate();
const challengeKey = (skill, day = challengeDay) => `${skill}|${day}`;

const addDays = (day, n) => { const [y, m, d] = day.split("-").map(Number); return localDate(new Date(y, m - 1, d + n)); };
const dayLabel = (day, opts) => { const [y, m, d] = day.split("-").map(Number); return new Date(y, m - 1, d).toLocaleDateString(undefined, opts); };

function renderChallengeWeek() {
  const today = localDate();
  $("#challengeDate").min = today;
  $("#challengeDate").value = challengeDay;
  $("#challengeWeek").innerHTML = Array.from({ length: 7 }, (_, i) => addDays(today, i)).map((day, i) => {
    const n = CHALLENGE_SKILLS.filter((s) => challenges.has(challengeKey(s.id, day))).length;
    const on = day === challengeDay;
    return `<button type="button" class="challenge-day ${on ? "is-active" : ""}" data-day="${day}" aria-pressed="${on}">
      <b>${i === 0 ? "Today" : dayLabel(day, { weekday: "short" })}</b>
      <span>${dayLabel(day, { month: "short", day: "numeric" })}</span>
      <span class="challenge-day__count">${n} of ${CHALLENGE_SKILLS.length} set</span>
    </button>`;
  }).join("");
}

const challengeStatus = (key) => challengeDrafts.has(key) ? "Unsaved changes" : challenges.has(key) ? "Saved" : "Not set";

// A challenge's timed sections: what to do, and for how long. Members get one timer per section.
const stepRow = (s = { text: "", minutes: 10 }, audio = false) => `<li class="challenge-step">
  <textarea class="field" data-step-text rows="1" maxlength="500" placeholder="What to do" aria-label="Section">${esc(s.text)}</textarea>
  <label><input class="field" data-step-min type="number" inputmode="numeric" min="1" max="180" value="${esc(s.minutes)}" aria-label="Minutes" /> min</label>
  <button type="button" class="icon-btn" data-step-remove aria-label="Remove this section">×</button>
  ${audio ? `<label class="challenge-step__record"><input type="radio" name="recordingPhase" data-step-record ${s.record ? "checked" : ""} /> Record in this section</label>` : ""}
</li>`;
const readChallenge = (form) => ({
  title: form.title.value, body: form.body.value,
  steps: [...form.querySelectorAll(".challenge-step")].map((li) => ({
    text: $("[data-step-text]", li).value, minutes: Number($("[data-step-min]", li).value),
    ...($("[data-step-record]", li)?.checked ? { record: true } : {}),
  })),
});

function challengeForm(s) {
  const key = challengeKey(s.id);
  const saved = challenges.get(key);
  const v = challengeDrafts.get(key) || saved || { title: "", body: "", steps: [] };
  const steps = v.steps.length ? v.steps : [undefined];
  return `<form class="challenge-form" data-skill="${s.id}" data-day="${challengeDay}">
    <div class="challenge-form__head">
      <h3 class="mini-habit" style="--hue:${s.hue}">${s.icon}<span>${esc(s.name)}</span></h3>
      <span class="muted" data-status>${challengeStatus(key)}</span>
    </div>
    <label class="challenge-form__field"><span class="ob-label">Challenge</span>
      <input class="field" name="title" maxlength="140" required value="${esc(v.title)}" /></label>
    <label class="challenge-form__field"><span class="ob-label">Details (optional)</span>
      <textarea class="field" name="body" rows="4" maxlength="2000">${esc(v.body)}</textarea></label>
    <div class="challenge-form__field"><span class="ob-label">Timed sections</span>
      <ol class="challenge-steps">${steps.map((x) => stepRow(x, s.challengeAudio)).join("")}</ol>
      <button type="button" class="link-btn challenge-steps__add" data-step-add>+ Add a section</button>
      ${s.challengeAudio ? `<label><input type="radio" name="recordingPhase" data-record-finish ${steps.some((step) => step?.record) ? "" : "checked"} /> Record after the last section</label>` : ""}
    </div>
    <div class="challenge-form__bar">
      ${saved ? `<button type="button" class="btn btn--secondary" data-remove>Remove</button>` : ""}
      <button type="submit" class="btn btn--primary">${saved ? "Save changes" : "Add challenge"}</button>
    </div>
  </form>`;
}

function renderChallenges() {
  renderChallengeWeek();
  $("#challengeForms").innerHTML = CHALLENGE_SKILLS.map(challengeForm).join("");
}

// Redraws one community's form, leaving what's being typed in the others alone.
function refreshChallenge(skill, day) {
  renderChallengeWeek();
  const el = $(`.challenge-form[data-skill="${skill}"][data-day="${day}"]`);
  if (el) el.outerHTML = challengeForm(SKILLS.find((s) => s.id === skill));
}

async function loadChallenges() {
  try {
    const { challenges: list } = await adminApi("challenges");
    challenges.clear();
    for (const c of list) challenges.set(challengeKey(c.skill, c.day), c);
    if (challengeDay < localDate()) challengeDay = localDate(); // the page was left open overnight
    renderChallenges();
  } catch (e) {
    $("#challengeForms").innerHTML = `<p class="empty">Couldn't load the challenges. ${esc(e.message)}</p>`;
  }
}

function pickChallengeDay(day) {
  if (!day || day < localDate()) return renderChallengeWeek();
  challengeDay = day;
  renderChallenges();
}

$("#challengeDate").addEventListener("change", (e) => pickChallengeDay(e.target.value));
$("#challengeWeek").addEventListener("click", (e) => {
  const day = e.target.closest("[data-day]")?.dataset.day;
  if (!day) return;
  pickChallengeDay(day);
  $(`#challengeWeek [data-day="${day}"]`)?.focus();
});

function challengeEdited(form) {
  const key = challengeKey(form.dataset.skill, form.dataset.day);
  challengeDrafts.set(key, readChallenge(form));
  $("[data-status]", form).textContent = challengeStatus(key);
}
$("#challengeForms").addEventListener("input", (e) => challengeEdited(e.target.closest(".challenge-form")));
$("#challengeForms").addEventListener("click", (e) => {
  const form = e.target.closest(".challenge-form");
  const list = form && $(".challenge-steps", form);
  const recordFinish = form && $("[data-record-finish]", form);
  if (e.target.closest("[data-step-add]")) {
    if (list.children.length >= 8) return toast("A challenge can have up to 8 sections.");
    list.insertAdjacentHTML("beforeend", stepRow(undefined, Boolean(recordFinish)));
    $("[data-step-text]", list.lastElementChild).focus();
  } else if (e.target.closest("[data-step-remove]")) {
    const row = e.target.closest(".challenge-step");
    if ($("[data-step-record]", row)?.checked) recordFinish.checked = true;
    row.remove();
    if (!list.children.length) list.insertAdjacentHTML("beforeend", stepRow(undefined, Boolean(recordFinish)));
  } else return;
  challengeEdited(form);
});

$("#challengeForms").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target;
  const { skill, day } = form.dataset;
  const key = challengeKey(skill, day);
  const sent = readChallenge(form);
  const btn = $("[type=submit]", form);
  btn.disabled = true;
  try {
    challenges.set(key, await adminApi("challenges", { method: "POST", body: { skill, day, ...sent } }));
    // Keep anything typed while it was saving.
    const draft = challengeDrafts.get(key);
    if (draft && JSON.stringify(draft) === JSON.stringify(sent)) challengeDrafts.delete(key);
    refreshChallenge(skill, day);
    toast("Challenge saved.");
  } catch (ex) {
    toast(ex.message);
    btn.disabled = false;
  }
});

$("#challengeForms").addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-remove]");
  if (!btn) return;
  const { skill, day } = btn.closest(".challenge-form").dataset;
  if (!confirm("Remove this challenge?")) return;
  btn.disabled = true;
  try {
    await adminApi(`challenges/${skill}/${day}`, { method: "DELETE" });
    challenges.delete(challengeKey(skill, day));
    challengeDrafts.delete(challengeKey(skill, day));
    refreshChallenge(skill, day);
    toast("Challenge removed.");
  } catch (ex) {
    toast(ex.message);
    btn.disabled = false;
  }
});

window.addEventListener("beforeunload", (e) => { if (challengeDrafts.size) e.preventDefault(); });

/* ---------- Email reminder subscriptions ---------- */

const usd = (cents) => `$${(cents / 100).toFixed(2)}`;

function subRow(s) {
  const status = !s.paid ? `<span class="pill pill--bad">Payment failed</span>`
    : s.ending ? `<span class="pill pill--rest">Canceled</span>` : `<span class="pill pill--done">Paying</span>`;
  const next = !s.paid ? "Reminders are paused" : s.ending ? `None. Ends ${fmtDate(s.periodEnd)}` : fmtDate(s.periodEnd);
  return `<tr>
    <td data-label="Subscriber"><div class="contact-cell"><b>${esc(s.name || "—")}</b>
      <span class="contact"><a class="contact--email" href="mailto:${esc(s.email)}">${esc(s.email)}</a></span></div></td>
    <td data-label="Pays">${usd(s.cents)}/month</td>
    <td data-label="Status">${status}</td>
    <td data-label="Since">${fmtDate(s.startedAt)}</td>
    <td data-label="Next payment">${next}<br /><a class="contact--email" href="${esc(s.stripeUrl)}" target="_blank" rel="noopener">View in Stripe</a></td>
  </tr>`;
}

function renderSubscriptions({ price, available, testMode, subscribers }) {
  const paying = subscribers.filter((s) => s.paid && !s.ending);
  $("#subsSummary").textContent = `${!available ? "Stripe isn't set up, so nobody can subscribe. " : testMode ? "Stripe test mode, no real money. " : ""
    }${paying.length} paying, ${usd(paying.reduce((sum, s) => sum + s.cents, 0))} a month`;
  const form = $("#priceForm");
  form.amount.value = (price / 100).toFixed(2);
  form.amount.disabled = form.querySelector("[type=submit]").disabled = false;
  $("#subRows").innerHTML = subscribers.map(subRow).join("")
    || `<tr><td colspan="5"><p class="empty">Nobody has subscribed yet.</p></td></tr>`;
}

async function loadSubscriptions() {
  try {
    renderSubscriptions(await adminApi("subscriptions"));
  } catch (e) {
    $("#subRows").innerHTML = `<tr><td colspan="5"><p class="empty">Couldn't load the subscriptions. ${esc(e.message)}</p></td></tr>`;
  }
}

$("#priceForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target;
  const btn = form.querySelector("[type=submit]");
  btn.disabled = true;
  try {
    const out = await adminApi("subscriptions/price", { method: "POST", body: { amount: Number(form.amount.value) } });
    renderSubscriptions(out);
    toast(`New subscribers will pay ${usd(out.price)} a month.`);
  } catch (ex) {
    toast(ex.message);
    btn.disabled = false;
  }
});

/* ---------- Load + events ---------- */

async function load() {
  const btn = $("#refreshBtn");
  btn.disabled = true;
  try {
    data = await adminApi("overview");
    renderStats();
    renderHealth();
    renderUsers();
    $("#updatedAt").textContent = `Updated ${new Date(data.generatedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
  } catch (e) {
    $("#userRows").innerHTML = `<tr><td colspan="6"><p class="empty">${esc(e.message)}</p></td></tr>`;
    toast(e.message);
  } finally {
    btn.disabled = false;
  }
}

$("#refreshBtn").addEventListener("click", () => { load(); loadChallenges(); loadSubscriptions(); });
$("#rangeSel").addEventListener("change", renderUsers);
$("#searchInput").addEventListener("input", renderUsers);

$("#copyEmails").addEventListener("click", async () => {
  const emails = filtered().map((u) => u.email).join(", ");
  if (!emails) return toast("No users to copy.");
  try {
    await navigator.clipboard.writeText(emails);
    toast(`Copied ${filtered().length} email address${filtered().length === 1 ? "" : "es"}.`);
  } catch {
    prompt("Copy these addresses:", emails);
  }
});

$("#userRows").addEventListener("click", (e) => {
  const t = e.target.closest("[data-compose]");
  if (t) {
    const same = compose?.id === t.dataset.user && compose?.channel === t.dataset.compose;
    compose = same ? null : { id: t.dataset.user, channel: t.dataset.compose };
    renderUsers();
    return;
  }
  if (e.target.closest("[data-cancel]")) { compose = null; renderUsers(); }
});

$("#userRows").addEventListener("submit", async (e) => {
  const form = e.target.closest(".compose");
  if (!form) return;
  e.preventDefault();
  const isEmail = form.dataset.channel === "email";
  const message = form.message.value.trim();
  if (isEmail && !form.subject.value.trim()) return form.subject.focus();
  if (!message) return form.message.focus();
  const btn = form.querySelector("[type=submit]");
  btn.disabled = true;
  try {
    const r = isEmail
      ? await adminApi("email", { method: "POST", body: { userId: form.dataset.user, subject: form.subject.value.trim(), message } })
      : await adminApi("text", { method: "POST", body: { userId: form.dataset.user, message } });
    compose = null;
    renderUsers();
    toast(isEmail ? "Email sent." : r.via === "template" ? "Sent as your approved template (their reply window is closed)." : "Message sent.");
  } catch (ex) {
    toast(ex.message);
    btn.disabled = false;
  }
});

load();
loadChallenges();
loadSubscriptions();
