// Login gate for the app pages. Load it in <head>, before the stylesheet.
// The page stays hidden until /api/auth/get-session returns a user. Otherwise the
// visitor goes to the landing page's login dialog, with ?next= set to bring them back.
// This fails closed: if the auth API can't be reached or answers with an error, the page stays
// hidden behind a "Can't connect" screen with a retry button. That isn't the same as being
// signed out, so it doesn't send anyone to log in.
// Signed-in users who haven't finished onboarding are sent to onboarding.html first.
//
// Admins (session.user.isAdmin, see lib/admin.js) also get a "View as Admin / User"
// switch in the nav. Admin view adds an Admin link to the dashboard (admin.html); User
// view hides it, so the site looks exactly as members see it. The choice is remembered
// per browser. This only changes what's shown: /api/admin checks admin rights itself.
(function () {
  // Where the nav's Feedback button goes (shown to signed-in users on every app page).
  // Paste the Google Form's link between the quotes, e.g. "https://forms.gle/…".
  // While it's empty, the button shows but does nothing.
  const FEEDBACK_URL = "https://forms.gle/zh9wDbYPLyUmyvwt8";

  const root = document.documentElement;
  root.style.visibility = "hidden";
  const VIEW_KEY = "tbl.viewAs";
  const page = location.pathname;
  const onPage = (name) => page.endsWith(`/${name}`);
  const here = () => page + location.search + location.hash;

  const toLogin = () => location.replace(`/?next=${encodeURIComponent(here())}#login`);

  // The page is still in the DOM with its scripts running, but hidden. Only this box is visible.
  const showCantConnect = () => {
    const box = document.createElement("div");
    box.className = "cant-connect";
    box.setAttribute("role", "alert");
    box.innerHTML = `
      <h1>Can't connect</h1>
      <p>We couldn't reach WhatIfThatsThePoint.com. Check your connection and try again.</p>
      <button type="button" class="btn btn--primary btn--lg">Try again</button>`;
    const btn = box.querySelector("button");
    btn.addEventListener("click", () => location.reload());
    const show = () => { document.body.append(box); btn.focus(); };
    document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", show) : show();
  };

  const getView = () => { try { return localStorage.getItem(VIEW_KEY) || "admin"; } catch { return "admin"; } };
  const setView = (v) => { try { localStorage.setItem(VIEW_KEY, v); } catch { /* private mode */ } };

  fetch("/api/auth/get-session", { credentials: "same-origin" })
    .then((r) => {
      if (r.ok) return r.json(); // null when signed out
      if (r.status === 401) return null;
      throw new Error(`get-session answered ${r.status}`);
    })
    .then((session) => {
      const user = session?.user;
      if (!user) return toLogin();

      const admin = Boolean(user.isAdmin);
      const view = admin ? getView() : "user";
      if (onPage("admin.html") && view !== "admin") return location.replace("/stream-platform/today.html");
      // Demo pages are only for demo accounts (lib/admin.js canSeeLanguageDemo). Their APIs
      // (/api/me/demo/spanish, /api/portfolio) check the same thing on the server.
      if (["language.html", "portfolio.html", "partners.html"].some(onPage) && !user.languageDemo) return location.replace("/stream-platform/today.html");

      // New accounts pick their habits and commitments before seeing the app
      // (admins can still reach the dashboard without doing so).
      if (!user.onboardedAt && !onPage("onboarding.html") && !onPage("admin.html")) {
        return location.replace(`/stream-platform/onboarding.html?next=${encodeURIComponent(here())}`);
      }
      window.currentUser = user;

      const ready = () => {
        const right = document.querySelector(".topnav__right");
        if (right) {
          // Swap the nav's Log In / Sign Up buttons for the user's name and a Log out button.
          right.querySelectorAll('a[href*="#login"], a[href*="#signup"]').forEach((a) => a.remove());
          // The name links to Settings (account details, two-factor authentication).
          const name = document.createElement("a");
          name.className = "topnav__user";
          name.href = "settings.html";
          name.title = "Settings";
          // Phones show just the initial (styles.css), so the label carries the name.
          const label = user.name || user.email;
          name.setAttribute("aria-label", `${label} (Settings)`);
          const initial = document.createElement("span");
          initial.className = "topnav__initial";
          initial.setAttribute("aria-hidden", "true");
          initial.textContent = label.trim().charAt(0).toUpperCase() || "?";
          const text = document.createElement("span");
          text.className = "topnav__name";
          text.textContent = label;
          name.append(initial, text);
          const out = document.createElement("button");
          out.className = "btn btn--secondary";
          out.textContent = "Log out";
          out.dataset.logout = "";
          right.prepend(name, out);

          if (admin) {
            const sw = document.createElement("div");
            sw.className = "view-switch";
            sw.setAttribute("role", "group");
            sw.setAttribute("aria-label", "View the site as");
            sw.innerHTML = ["admin", "user"].map((v) =>
              `<button type="button" data-view="${v}" aria-pressed="${v === view}">${v === "admin" ? "Admin" : "User"}</button>`).join("");
            sw.addEventListener("click", (e) => {
              const v = e.target.closest("[data-view]")?.dataset.view;
              if (!v || v === view) return;
              setView(v);
              if (v === "admin") location.href = "/stream-platform/admin.html";
              else if (onPage("admin.html")) location.href = "/stream-platform/today.html";
              else location.reload();
            });
            right.prepend(sw);
          }

          // Feedback: opens the form in a new tab. Phones show just the icon (styles.css).
          const fb = document.createElement("a");
          fb.className = "feedback-btn";
          fb.innerHTML = '<svg class="ico" viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M3 4h14v10H9l-4 3v-3H3z"/><path d="M7 8h6M7 11h4"/></svg><span>Feedback</span>';
          fb.setAttribute("aria-label", "Send feedback");
          if (FEEDBACK_URL) {
            fb.href = FEEDBACK_URL;
            fb.target = "_blank";
            fb.rel = "noopener";
          } else {
            fb.setAttribute("aria-disabled", "true");
            fb.title = "The feedback form isn't linked yet";
          }

          // Donate: the public donate page. Same look as Feedback, and also just an icon on phones.
          const give = document.createElement("a");
          give.className = "feedback-btn";
          give.href = "/donate.html";
          give.setAttribute("aria-label", "Donate");
          give.innerHTML = '<svg class="ico" viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M10 16.5C5.5 13 3 10.5 3 7.5A3.5 3.5 0 0 1 10 6a3.5 3.5 0 0 1 7 1.5c0 3-2.5 5.5-7 9z"/></svg><span>Donate</span>';
          right.prepend(give, fb);
        }

        // Log out buttons: the nav's (hidden on phones) and the one on Settings.
        document.querySelectorAll("[data-logout]").forEach((btn) => btn.addEventListener("click", () =>
          fetch("/api/auth/sign-out", {
            method: "POST", credentials: "same-origin",
            headers: { "content-type": "application/json" }, body: "{}",
          }).finally(() => location.replace("/"))));

        const links = document.querySelector(".topnav__links");
        if (user.languageDemo && links && !links.querySelector('a[href="language.html"]')) {
          const a = document.createElement("a");
          a.href = "language.html";
          a.className = `topnav__link${onPage("language.html") ? " is-active" : ""}`;
          a.textContent = "Learn a Language";
          links.append(a);
        }
        if (admin && view === "admin" && links) {
          const a = document.createElement("a");
          a.href = "admin.html";
          a.className = `topnav__link${onPage("admin.html") ? " is-active" : ""}`;
          a.textContent = "Admin";
          links.append(a);
        }
        root.style.visibility = "";
      };
      document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", ready) : ready();
    })
    .catch((e) => { console.error(e); showCantConnect(); });
})();
