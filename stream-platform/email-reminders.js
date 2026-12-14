// The email reminders box on Settings, Today and the last onboarding step: which reminders to email,
// and whether the address is confirmed. Server side: lib/email-reminders.js, GET/POST /api/me/email.
//
//   EmailReminders.mount(root, status, onChange?)   status: the `email` part of /api/me/state, or
//                                                   GET /api/me/email. onChange(status) runs after each save.
//
// Each change saves right away. Everything starts unticked: emails are opt-in.
// It declares only `EmailReminders`, so pages keep their own `$`/`esc`.
const EmailReminders = (() => {
  const e = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const clock = (t) => { const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
  const HOURS = Array.from({ length: 18 }, (_, i) => `${String(i + 5).padStart(2, "0")}:00`); // 5 AM to 10 PM

  async function api(path, body) {
    let res;
    try {
      res = await fetch(`/api/me/${path}`, body === undefined ? { credentials: "same-origin" }
        : { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    } catch {
      throw new Error("Can't reach the server. Check your connection and try again.");
    }
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.message || `Request failed (${res.status})`);
    return data;
  }

  const isOn = (s) => s.commitments || s.challenges.length > 0;

  function noticeHTML(s) {
    if (!isOn(s)) return "";
    if (!s.confirmed) {
      return `<div class="notice"><span><b>${s.confirmSent ? "Check your inbox." : "Confirm your email."}</b>
        ${s.confirmSent ? `Click the link we sent to ${e(s.address)} to start your reminders.` : `We need to check that ${e(s.address)} is yours before we send reminders.`}
        <button type="button" class="link-btn" data-email-confirm>${s.confirmSent ? "Send it again" : "Send me a link"}</button></span></div>`;
    }
    if (!s.running) return `<div class="notice"><span>Your choices are saved, but automatic reminders aren't running right now. They'll start once they are.</span></div>`;
    return `<div class="notice notice--ok"><span><b>Reminders go to ${e(s.address)}.</b> Every email has an unsubscribe link.</span></div>`;
  }

  function html(s) {
    const times = HOURS.includes(s.challengeTime) ? HOURS : [...HOURS, s.challengeTime].sort();
    const tick = (attrs, on, label) => `<label class="email-box__tick"><input type="checkbox" ${attrs} ${on ? "checked" : ""} /><span>${label}</span></label>`;
    return `<form class="email-box">
      ${tick("data-commitments", s.commitments, "<b>My commitments.</b> An email before each session, and another afterward if you haven't logged it.")}
      <fieldset class="email-box__group">
        <legend>Daily challenges</legend>
        <p class="muted">One email a day with the challenges you haven't done yet.</p>
        <div class="email-box__list">${s.communities.map((c) => tick(`data-challenge="${e(c.id)}"`, s.challenges.includes(c.id), e(c.name))).join("")}</div>
        <label class="commit__field email-box__time"><span class="ob-label">Email me at</span>
          <select class="field" data-time>${times.map((t) => `<option value="${t}" ${t === s.challengeTime ? "selected" : ""}>${clock(t)}</option>`).join("")}</select></label>
      </fieldset>
      <div data-email-notice role="status">${noticeHTML(s)}</div>
      <p class="ob__err" data-email-err role="alert"></p>
    </form>`;
  }

  function mount(root, status, onChange = () => {}) {
    let s = status;
    if (!s.configured) {
      root.innerHTML = `<div class="notice">Email reminders aren't switched on for this server yet.</div>`;
      return;
    }
    root.innerHTML = html(s);
    const form = root.querySelector("form");
    const error = (msg) => { form.querySelector("[data-email-err]").textContent = msg; };
    const boxes = () => [...form.querySelectorAll("[data-challenge]")];

    function show(next) {
      s = next;
      form.querySelector("[data-email-notice]").innerHTML = noticeHTML(s);
      onChange(s);
    }

    // Saves run one at a time, each with what's on screen when it starts, so quick clicks can't
    // finish out of order.
    let queue = Promise.resolve();
    const save = () => {
      queue = queue.then(async () => {
        error("");
        try {
          show(await api("email", {
            commitments: form.querySelector("[data-commitments]").checked,
            challenges: boxes().filter((b) => b.checked).map((b) => b.dataset.challenge),
            challengeTime: form.querySelector("[data-time]").value,
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
          }));
        } catch (ex) {
          // Show what's really saved. The confirmation email can fail after the choices were saved.
          await refresh();
          form.querySelector("[data-commitments]").checked = s.commitments;
          for (const b of boxes()) b.checked = s.challenges.includes(b.dataset.challenge);
          form.querySelector("[data-time]").value = s.challengeTime;
          error(ex.message);
        }
      });
    };
    const refresh = () => api("email").then(show, () => {});

    form.addEventListener("submit", (ev) => ev.preventDefault());
    form.addEventListener("change", save);
    form.addEventListener("click", async (ev) => {
      const btn = ev.target.closest("[data-email-confirm]");
      if (!btn) return;
      btn.disabled = true;
      error("");
      try { show(await api("email/confirm", {})); } catch (ex) { error(ex.message); btn.disabled = false; }
    });
    // Back from clicking the link in another tab.
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && isOn(s) && !s.confirmed) refresh();
    });
  }

  return { mount, load: () => api("email") };
})();
