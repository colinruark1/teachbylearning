// Landing pages (index.html, growth.html, how-we-help.html, companies.html): compounding
// curve, 1% calculator, skill chips, the notebook sheet, and the Better Auth login dialog
// (email + password, then TOTP two-factor). Each part runs only on the pages that have it.

const $ = (sel, root = document) => root.querySelector(sel);

/* ---------- Hero stats ---------- */
if ($("#heroStats")) $("#heroStats").innerHTML = [
  [SKILLS.length, "skills"],
  ["37.8×", "in a year"],
].map(([v, l]) => `<li><b>${v}</b><span>${l}</span></li>`).join("");

/* ---------- Compounding curve ---------- */
// Plot 1.01^d (up) and 0.99^d (down) for d in 0..365 on a linear scale, so the
// hockey-stick shape of compounding is visible.
(function drawCurve() {
  if (!$("#curveUp")) return;
  const X0 = 30, X1 = 390, Y_ZERO = 226, Y_TOP = 20;
  const MAX = Math.pow(1.01, 365);                        // 37.8
  const y = (v) => Y_ZERO - (v / MAX) * (Y_ZERO - Y_TOP);
  const pts = (rate) => {
    let d = "";
    for (let i = 0; i <= 365; i += 5) {
      const x = X0 + (i / 365) * (X1 - X0);
      d += `${i ? "L" : "M"}${x.toFixed(1)} ${y(Math.pow(rate, i)).toFixed(1)}`;
    }
    return d;
  };
  $("#curveUp").setAttribute("d", pts(1.01));
  $("#curveDown").setAttribute("d", pts(0.99));
})();

/* ---------- 1% calculator ---------- */
const days = $("#calcDays");
if (days) {
  const updateCalc = () => {
    const d = Number(days.value);
    $("#calcDaysOut").textContent = d;
    $("#calcMult").textContent = `${Math.pow(1.01, d).toFixed(2)}×`;
  };
  days.addEventListener("input", updateCalc);
  updateCalc();
}

/* ---------- Skill chips ---------- */
if ($("#skillChips")) $("#skillChips").innerHTML = SKILLS.map((s) => `
  <li>
    <a class="skill-chip" href="stream-platform/${skillHref(s.id)}" style="--hue:${s.hue}">
      <span class="skill-chip__ico">${s.icon}</span>
      <span class="skill-chip__name">${s.name}</span>
      <span class="skill-chip__meta">${s.subs.length} topics</span>
    </a>
  </li>`).join("");

/* ---------- Notebook: today's date and pen marks ---------- */
$("#sheetDate").textContent = new Date().toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

// Text on the ruled lines. The sheet's lines are drawn every --rule px, starting --rule-top
// px down (landing.css), and every text block's line-height is a multiple of --rule. This
// pushes each [data-rule] block down by 0–31px so its first baseline sits on a line, and the
// lines after it follow. Index cards have their own ruling ([data-card-rule]: 26px lines,
// the first at 71px). Positions come from offsetTop, so the cards' tilt doesn't skew them.
const sheet = $(".sheet");
function onTheLines() {
  const css = getComputedStyle(sheet);
  const rule = parseFloat(css.getPropertyValue("--rule")) || 32;
  const top = parseFloat(css.getPropertyValue("--rule-top")) || 96;
  const targets = [
    ...[...document.querySelectorAll("[data-rule]")].map((el) => ({ el, box: sheet, rule, first: top + rule - 1 })),
    ...[...document.querySelectorAll("[data-card-rule]")].map((el) => ({ el, box: el.closest(".math__card"), rule: 26, first: 71 })),
  ];
  for (const t of targets) t.el.style.marginTop = ""; // start from the stylesheet's spacing
  // In page order, so each nudge is measured after the ones above it.
  for (const { el, box, rule: r, first } of targets) {
    if (!el.offsetParent) continue; // hidden
    let mark = el.querySelector(":scope > .baseline-probe");
    if (!mark) {
      mark = document.createElement("span");
      mark.className = "baseline-probe";
      mark.setAttribute("aria-hidden", "true");
      mark.style.cssText = "display:inline-block;width:0;height:0;vertical-align:baseline";
      el.prepend(mark);
      // The source's indentation after the probe would otherwise show as a leading space.
      const next = mark.nextSibling;
      if (next?.nodeType === Node.TEXT_NODE) next.data = next.data.trimStart();
    }
    let y = 0;
    for (let n = mark; n && n !== box; n = n.offsetParent) y += n.offsetTop;
    const nudge = (((first - y) % r) + r) % r;
    if (nudge > 0.5) el.style.marginTop = `${parseFloat(getComputedStyle(el).marginTop) + nudge}px`;
  }
}
onTheLines();

// Elements with data-mark="underline|circle|highlight|crossed-off|box" get a hand-drawn pen
// mark (Rough Notation, loaded from jsDelivr) the first time they scroll into view. Colors
// come from palette.css (--pen, --pen-red, --highlighter) and follow palette changes.
(function penMarks() {
  if (!window.RoughNotation) return; // CDN blocked: the page simply has no pen marks
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const token = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const colorFor = (type) => token(type === "highlight" ? "--highlighter" : type === "crossed-off" ? "--pen-red" : "--pen");
  const OPTS = {
    underline:     { strokeWidth: 2.5, padding: 1, iterations: 2 },
    circle:        { strokeWidth: 2, padding: [4, 8], iterations: 1 },
    highlight:     { iterations: 1, multiline: true },
    "crossed-off": { strokeWidth: 2.5, padding: 4, iterations: 1 },
    box:           { strokeWidth: 2, padding: 6, iterations: 2 },
  };
  const marks = [];
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      io.unobserve(e.target);
      const type = e.target.dataset.mark;
      const a = RoughNotation.annotate(e.target, {
        type, color: colorFor(type), animate: !calm, animationDuration: 900, ...(OPTS[type] || {}),
      });
      marks.push({ a, type });
      setTimeout(() => a.show(), calm ? 0 : 250);
    }
  }, { rootMargin: "0px 0px -15% 0px" });
  document.querySelectorAll("[data-mark]").forEach((el) => io.observe(el));

  // The marks are SVG strokes, so redraw them in the new colors when the palette changes.
  new MutationObserver(() => marks.forEach(({ a, type }) => { a.color = colorFor(type); }))
    .observe(document.documentElement, { attributes: true, attributeFilter: ["data-palette"] });
  // Re-fit the text to the lines when fonts arrive or the width changes, then redraw the
  // marks so they follow the text.
  const redraw = () => marks.forEach(({ a }) => { if (a.isShowing()) { a.hide(); a.show(); } });
  window.relayoutSheet = () => { onTheLines(); redraw(); };
})();

const relayout = () => (window.relayoutSheet || onTheLines)();
document.fonts?.ready.then(relayout);
let resizeTimer;
addEventListener("resize", () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(relayout, 120); });

/* ---------- Login (TEMP-NO-LOGIN: switched off) ---------- */
// Login is switched off while the database (Supabase) isn't connected. The Log In / Sign Up /
// Start buttons go straight into the app, and skill chips open their community directly.
// To bring login back: delete this block and uncomment the original code below it
// (search the repo for TEMP-NO-LOGIN for the other places to restore).
const APP_URL = "/stream-platform/";
document.querySelectorAll("[data-open-login]").forEach((btn) =>
  btn.addEventListener("click", () => { location.href = APP_URL; }));
// Old links to index.html#login / #signup go to the app too.
if (location.hash === "#login" || location.hash === "#signup") {
  const next = new URLSearchParams(location.search).get("next") || "";
  location.replace(next.startsWith("/stream-platform/") ? next : APP_URL);
}

// ---- Original login dialog (restore when the database is back) ----
// Only the home page has the dialog; the other pages link to index.html#login / #signup.
// if ($("#loginDialog")) {
// /* ---------- Login dialog (Better Auth + 2FA) ---------- */
// let signedIn = false;
// // The app requires login, so a skill chip opens sign-up first for signed-out visitors.
// $("#skillChips").addEventListener("click", (e) => {
//   const a = e.target.closest(".skill-chip");
//   if (!a || signedIn) return;
//   e.preventDefault();
//   history.replaceState(null, "", `?next=${encodeURIComponent("/" + a.getAttribute("href"))}`);
//   openLogin("signup");
// });
//
// const dlg = $("#loginDialog");
// const credForm = $("#credForm"), enrollForm = $("#enrollForm"), verifyForm = $("#verifyForm");
// const errEl = $("#loginErr");
// let mode = "login";        // "login" | "signup"
// let password = "";         // kept in memory only, to enrol 2FA right after sign-up/sign-in
// let backupMode = false;    // verify step: TOTP vs backup code
//
// const COPY = {
//   login:  ["Welcome back", "Log in to keep your streak going."],
//   signup: ["Join the 1%", "Create an account and start your streak today."],
//   enroll: ["Secure your account", "Two-factor authentication is required for every account."],
//   verify: ["Two-factor check", "Enter the code from your authenticator app."],
// };
// const setHead = (key) => { [$("#loginTitle").textContent, $("#loginSub").textContent] = COPY[key]; };
// const showErr = (msg = "") => { errEl.textContent = msg; };
//
// const showStep = (step) => {
//   for (const f of [credForm, enrollForm, verifyForm]) f.hidden = f.dataset.step !== step;
//   setHead(step === "cred" ? mode : step);
//   showErr();
//   if (dlg.open) {
//     [...document.querySelectorAll(`[data-step="${step}"] input:not([type=checkbox])`)]
//       .find((el) => !el.closest("[hidden]"))?.focus();
//   }
// };
//
// const setMode = (m) => {
//   mode = m;
//   const signup = m === "signup";
//   credForm.querySelectorAll("[data-signup-only]").forEach((el) => (el.hidden = !signup));
//   credForm.password.autocomplete = signup ? "new-password" : "current-password";
//   $("#credSubmit").textContent = signup ? "Create account" : "Log In";
//   $("#loginSwitchText").textContent = signup ? "Already a member?" : "New here?";
//   $("#loginSwitch").textContent = signup ? "Log in" : "Create an account";
//   showStep("cred");
// };
//
// const openLogin = (m = "login") => { if (!dlg.open) dlg.showModal(); setMode(m); };
// // After login, return to the app page that sent the visitor here (?next=), else Communities (the app root redirects there).
// const nextUrl = () => {
//   const next = new URLSearchParams(location.search).get("next") || "";
//   return next.startsWith("/stream-platform/") ? next : "/stream-platform/";
// };
// const finish = () => { password = ""; location.href = nextUrl(); };
//
// // Disable a form's submit button while a request is in flight.
// const busy = async (form, fn) => {
//   const btn = form.querySelector("[type=submit]");
//   btn.disabled = true;
//   try { await fn(); } catch (e) { showErr(friendly(e)); } finally { btn.disabled = false; }
// };
// const friendly = (e) => ({
//   INVALID_EMAIL_OR_PASSWORD: "That email and password don't match.",
//   USER_ALREADY_EXISTS: "An account with that email already exists — try logging in.",
//   USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: "An account with that email already exists — try logging in.",
//   PASSWORD_TOO_SHORT: "Password must be at least 8 characters.",
//   INVALID_CODE: "That code didn't work. Check your app and try again.",
//   INVALID_BACKUP_CODE: "That backup code didn't work.",
// }[e.code] || e.message);
//
// async function startEnroll() {
//   const { totpURI, backupCodes } = await Auth.enable2fa(password);
//   const qr = qrcode(0, "M");
//   qr.addData(totpURI);
//   qr.make();
//   $("#enrollQr").innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
//   $("#enrollSecret").textContent = new URL(totpURI).searchParams.get("secret");
//   $("#enrollBackup").innerHTML = backupCodes.map((c) => `<li><code>${c}</code></li>`).join("");
//   enrollForm.code.value = "";
//   showStep("enroll");
// }
//
// const setBackupMode = (on) => {
//   backupMode = on;
//   $("#verifyLabel").textContent = on ? "Backup code" : "6-digit code from your authenticator app";
//   verifyForm.code.inputMode = on ? "text" : "numeric";
//   $("#useBackup").textContent = on ? "Use authenticator app instead" : "Use a backup code instead";
//   verifyForm.code.value = "";
//   verifyForm.code.focus();
// };
//
// credForm.addEventListener("submit", (e) => {
//   e.preventDefault();
//   busy(credForm, async () => {
//     const email = credForm.email.value.trim();
//     password = credForm.password.value;
//     if (!credForm.email.checkValidity() || !email) throw new Error("Enter a valid email address.");
//     if (password.length < 8) throw new Error("Password must be at least 8 characters.");
//
//     if (mode === "signup") {
//       const name = credForm.name.value.trim() || email.split("@")[0];
//       await Auth.signUp(name, email, password);
//       return startEnroll();
//     }
//     const res = await Auth.signIn(email, password);
//     if (res?.twoFactorRedirect) { setBackupMode(false); return showStep("verify"); }
//     // Signed in but 2FA was never finished — require it before entering the app.
//     if (!res?.user?.twoFactorEnabled) return startEnroll();
//     finish();
//   });
// });
//
// enrollForm.addEventListener("submit", (e) => {
//   e.preventDefault();
//   busy(enrollForm, async () => {
//     const code = enrollForm.code.value.replace(/\s/g, "");
//     if (!/^\d{6}$/.test(code)) throw new Error("Enter the 6-digit code from your app.");
//     await Auth.verifyTotp(code);
//     finish();
//   });
// });
//
// verifyForm.addEventListener("submit", (e) => {
//   e.preventDefault();
//   busy(verifyForm, async () => {
//     const code = verifyForm.code.value.trim();
//     const trust = verifyForm.trustDevice.checked;
//     if (backupMode) await Auth.verifyBackupCode(code, trust);
//     else {
//       if (!/^\d{6}$/.test(code.replace(/\s/g, ""))) throw new Error("Enter the 6-digit code from your app.");
//       await Auth.verifyTotp(code.replace(/\s/g, ""), trust);
//     }
//     finish();
//   });
// });
//
// $("#useBackup").addEventListener("click", () => setBackupMode(!backupMode));
// $("#loginSwitch").addEventListener("click", () => setMode(mode === "login" ? "signup" : "login"));
// $("#loginClose").addEventListener("click", () => dlg.close());
// dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); }); // backdrop click
// dlg.addEventListener("close", () => { password = ""; });
//
// document.querySelectorAll("[data-open-login]").forEach((btn) =>
//   btn.addEventListener("click", () => openLogin(btn.dataset.mode || "login")));
//
// // Other pages link here as index.html#login / #signup.
// if (location.hash === "#login" || location.hash === "#signup") {
//   openLogin(location.hash.slice(1));
//   history.replaceState(null, "", location.pathname + location.search);
// }
//
// // Signed in already? Swap the nav buttons for "Go to the app" + "Log out".
// Auth.getSession().then((s) => {
//   if (!s?.user) return;
//   signedIn = true;
//   const actions = $(".lnav__actions");
//   actions.innerHTML = `
//     <button class="btn btn--secondary" id="logoutBtn">Log out</button>
//     <a class="btn btn--primary" href="${nextUrl()}">Go to the app</a>`;
//   $("#logoutBtn").addEventListener("click", async () => {
//     try { await Auth.signOut(); } finally { location.reload(); }
//   });
// }).catch(() => { /* auth server unavailable (e.g. opened as a file) — stay signed out */ });
// }
