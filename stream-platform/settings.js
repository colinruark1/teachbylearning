// Settings (settings.html): account details, email reminders (email-reminders.js) and optional two-factor authentication.
// Two-factor uses Better Auth's twoFactor plugin through ../auth-client.js:
//   off → enable2fa(password) → scan QR / save backup codes → verifyTotp(code) → on
//   on  → newBackupCodes(password) | disable2fa(password)
// Admin accounts (lib/admin.js) need it on before the admin dashboard opens for them.
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const box = $("#tfa");
let user = null;

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("is-shown");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove("is-shown"), 3200);
}

const friendly = (e) => ({
  INVALID_PASSWORD: "That password isn't right.",
  INVALID_CODE: "That code didn't work. Check your app and try again.",
}[e.code] || e.message);

const codesHTML = (codes) => `
  <div class="tfa__codes">
    <p><b>Backup codes.</b> Each one works once if you lose your phone. Save them somewhere safe; they won't be shown again.</p>
    <ul>${codes.map((c) => `<li><code>${esc(c)}</code></li>`).join("")}</ul>
    <button type="button" class="link-btn" data-copy>Copy codes</button>
  </div>`;

const passwordForm = (action, label, cls = "btn--primary") => `
  <form class="tfa__form" data-form="${action}">
    <label class="tfa__field"><span>Password</span>
      <input class="field" name="password" type="password" autocomplete="current-password" required /></label>
    <button class="btn ${cls}" type="submit">${label}</button>
  </form>`;

function render() {
  $("#accName").textContent = user.name || "—";
  $("#accEmail").textContent = user.email;
  const adminHint = user.adminNeeds2fa
    ? `<p class="tfa__note">Your account is an admin. Turn on two-factor to open the admin dashboard.</p>` : "";
  box.innerHTML = user.twoFactorEnabled
    ? `<p class="tfa__status tfa__status--on">On</p>
       <p class="muted">When you log in, you'll also enter a code from your authenticator app.</p>
       <details class="tfa__more"><summary>Get new backup codes</summary>
         <p class="muted">Your old backup codes stop working.</p>${passwordForm("codes", "Make new codes", "btn--secondary")}</details>
       <details class="tfa__more"><summary>Turn off two-factor</summary>
         <p class="muted">You'll log in with just your email and password.</p>${passwordForm("disable", "Turn off", "btn--secondary")}</details>
       <div id="tfaCodes"></div>`
    : `<p class="tfa__status">Off</p>
       <p class="muted">Add a second step when you log in: a 6-digit code from an authenticator app such as Google Authenticator, 1Password or Authy. Enter your password to start.</p>
       ${adminHint}${passwordForm("enable", "Set up two-factor")}`;
}

function renderSetup({ totpURI, backupCodes }) {
  const qr = qrcode(0, "M");
  qr.addData(totpURI);
  qr.make();
  box.innerHTML = `
    <ol class="tfa__steps">
      <li>Scan this QR code with your authenticator app.
        <div class="tfa__qr">${qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true })}</div>
        <details><summary>Can't scan? Enter this key instead</summary><code class="tfa__key">${esc(new URL(totpURI).searchParams.get("secret"))}</code></details>
      </li>
      <li>${codesHTML(backupCodes)}</li>
      <li>Enter the 6-digit code your app shows.
        <form class="tfa__form" data-form="verify">
          <label class="tfa__field"><span>Code</span>
            <input class="field" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required /></label>
          <button class="btn btn--primary" type="submit">Turn on</button>
          <button class="btn btn--secondary" type="button" data-cancel>Cancel</button>
        </form>
      </li>
    </ol>`;
  $('[name="code"]', box).focus();
}

async function refresh() {
  const s = await Auth.getSession();
  if (!s?.user) return location.replace(`/?next=${encodeURIComponent(location.pathname)}#login`);
  user = s.user;
  render();
}

box.addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target;
  const btn = form.querySelector("[type=submit]");
  const password = form.password?.value;
  btn.disabled = true;
  try {
    switch (form.dataset.form) {
      case "enable":
        renderSetup(await Auth.enable2fa(password));
        return;
      case "verify": {
        const code = form.code.value.replace(/\s/g, "");
        if (!/^\d{6}$/.test(code)) throw new Error("Enter the 6-digit code from your app.");
        await Auth.verifyTotp(code);
        toast("Two-factor is on.");
        // Reload so the nav picks up anything that depends on it (e.g. the admin switch).
        setTimeout(() => location.reload(), 900);
        return;
      }
      case "codes": {
        const { backupCodes } = await Auth.newBackupCodes(password);
        $("#tfaCodes").innerHTML = codesHTML(backupCodes);
        form.closest("details").open = false;
        return;
      }
      case "disable":
        if (!confirm("Turn off two-factor authentication?")) return;
        await Auth.disable2fa(password);
        toast("Two-factor is off.");
        setTimeout(() => location.reload(), 900);
        return;
    }
  } catch (err) {
    toast(friendly(err));
  } finally {
    btn.disabled = false;
  }
});

box.addEventListener("click", (e) => {
  if (e.target.closest("[data-cancel]")) render();
  if (e.target.closest("[data-copy]")) {
    const codes = [...box.querySelectorAll(".tfa__codes code")].map((c) => c.textContent).join("\n");
    navigator.clipboard.writeText(codes).then(() => toast("Backup codes copied."), () => toast("Couldn't copy. Select them instead."));
  }
});

refresh().catch((e) => { box.innerHTML = `<p class="muted">Couldn't load your account. ${esc(e.message)}</p>`; });

/* ---------- Email reminders ---------- */

const emailBox = $("#emailBox");
const params = new URLSearchParams(location.search);
// Back from paying (?subscribed=1, the success_url in lib/email-subscription.js).
const justPaid = params.has("subscribed");
(justPaid ? EmailReminders.subscribed().catch(() => EmailReminders.load()) : EmailReminders.load())
  .then((s) => {
    EmailReminders.mount(emailBox, s);
    if (justPaid) {
      toast(!s.subscription.paid ? "Your payment is still going through. Reload in a minute."
        : s.commitments || s.challenges.length ? "You're subscribed." : "You're subscribed. Now pick your reminders.");
    }
  })
  .catch((e) => { emailBox.innerHTML = `<p class="muted">Couldn't load your email reminders. ${esc(e.message)}</p>`; })
  .finally(() => {
    // Back from the link in the confirmation email (?email=confirmed, plus &error=… if it failed).
    if (!params.has("email") && !justPaid) return;
    if (params.has("email")) toast(params.has("error") ? "That link has expired or doesn't work. Send a new one below." : "Your email is confirmed.");
    history.replaceState(null, "", location.pathname);
    $("#email-reminders").scrollIntoView();
  });
