// The email reminders box on Settings, Today and the last onboarding step: which reminders to email,
// the monthly subscription they need, and whether the address is confirmed. Server side:
// lib/email-reminders.js and lib/email-subscription.js, /api/me/email.
//
//   EmailReminders.mount(root, status, onChange?)   status: the `email` part of /api/me/state, or
//                                                   GET /api/me/email. onChange(status) runs after each save.
//
// Each change saves right away. Everything starts unticked: emails are opt-in. Canceling is one
// click with nothing to confirm, because it can be undone just as easily.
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
  const money = (cents) => `$${cents % 100 ? (cents / 100).toFixed(2) : cents / 100}`;
  const day = (t) => new Date(t).toLocaleDateString(undefined, { month: "long", day: "numeric" });

  // data-plan names the call it makes: POST /api/me/email/<plan>.
  function planHTML({ subscription: p, running }) {
    const cancel = `<button type="button" class="btn btn--secondary" data-plan="cancel">Cancel subscription</button>`;
    const box = (text, buttons, cls = "") => `<div class="notice email-plan ${cls}"><span>${text}</span><div class="email-plan__actions">${buttons}</div></div>`;
    const test = p.testMode ? " <b>Test mode: no real charges.</b>" : "";
    if (p.state === "active") return box(`<b>${money(p.cents)} a month.</b> Renews ${day(p.periodEnd)}.${test}`, cancel);
    if (p.state === "ending") {
      return box(`<b>Canceled. You won't be charged again.</b> Your reminders keep working until ${day(p.periodEnd)}.${test}`,
        `<button type="button" class="btn btn--secondary" data-plan="resume">Keep my subscription</button>`);
    }
    if (p.state === "unpaid") {
      return box(`<b>Your last payment didn't go through,</b> so your reminders are paused.${test}`,
        `<button type="button" class="btn btn--primary" data-plan="pay">Pay now</button>${cancel}`, "email-plan--bad");
    }
    const why = ` <a class="link-btn" href="/why-email-reminders.html">Why it costs money</a>`; // the public explainer page
    if (!p.available || !running) return box(`<b>Email reminders are a paid extra.</b> You can't subscribe just yet. Please check back soon.${why}`, "");
    return box(`<b>Email reminders cost ${money(p.price)} a month.</b> It renews each month until you cancel: one click here, or from the link in any reminder.${why}${test}`,
      `<button type="button" class="btn btn--primary" data-plan="subscribe">Subscribe for ${money(p.price)}/month</button>`);
  }

  function noticeHTML(s) {
    if (!s.subscription.paid) return isOn(s) && s.subscription.state === "none" ? `<p class="muted">Your choices are saved. They start when you subscribe.</p>` : "";
    if (!isOn(s)) return `<div class="notice"><span><b>No reminders are on.</b> Tick the ones you want above.</span></div>`;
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
      <div data-email-plan aria-live="polite">${planHTML(s)}</div>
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
    let shownPlan = planHTML(s);
    const boxes = () => [...form.querySelectorAll("[data-challenge]")];

    function show(next) {
      s = next;
      form.querySelector("[data-email-notice]").innerHTML = noticeHTML(s);
      // Only when it changed, so saving a tick doesn't take the keyboard focus off a button here.
      const plan = planHTML(s);
      if (plan !== shownPlan) form.querySelector("[data-email-plan]").innerHTML = shownPlan = plan;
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
      const btn = ev.target.closest("[data-plan]");
      if (!btn) return;
      btn.disabled = true;
      error("");
      try {
        await queue; // a tick made just before is saved before leaving for the payment page
        const next = await api(`email/${btn.dataset.plan}`, {});
        if (next.url) { location.href = next.url; return; } // the button stays off while Stripe loads
        show(next);
        form.querySelector("[data-plan]")?.focus();
      } catch (ex) {
        error(ex.message);
      }
      btn.disabled = false;
    });
    // Back from the payment page with the browser's Back button, which can restore the page as it was.
    addEventListener("pageshow", (ev) => {
      if (!ev.persisted) return;
      for (const b of form.querySelectorAll("[data-plan]")) b.disabled = false;
      refresh();
    });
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

  // subscribed: call instead of load when the member comes back from paying.
  return { mount, load: () => api("email"), subscribed: () => api("email/subscribed", {}) };
})();
