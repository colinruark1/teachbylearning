// AI portfolio summary prototype (portfolio.html). Loads demo/portfolios/<slug>.md, renders
// the profile, and on "Summarize for employers" asks /api/portfolio/<slug>/summary for an AI
// summary. If that can't be reached (a plain static server, no API key), it shows the rule-based
// stand-in from portfolio-data.js and says so.
import { parsePortfolio, portfolioStats, habitSummary, fallbackSummary, HABIT_NAMES } from "./portfolio-data.js";
import { parsePartnerships, withOutcomes, partnershipStats } from "./partners-data.js";
import { weeklyChart } from "./weekly-chart.js";

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const HUES = { leetcode: 150, gym: 0, reading: 265, poetry: 25 };
const fmt = (iso, opts = { month: "short", day: "numeric" }) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", ...opts });
const hueFor = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);

// /p/<slug> on Vercel, or portfolio.html?u=<slug>; defaults to the demo account.
const slug = (new URLSearchParams(location.search).get("u")
  || location.pathname.match(/^\/p\/([^/]+)\/?$/)?.[1] || "maya-okafor").toLowerCase();

let portfolio, stats, partnership = null, summaryResult = null;

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("is-shown");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove("is-shown"), 2600);
}

/* ---------- Profile ---------- */

function renderProfile() {
  const pr = portfolio.profile, o = stats.overall, c = stats.community;
  const name = pr.Name || "Member";
  document.title = `${name} · Portfolio · Teach by Learning`;
  const avatar = $("#pfAvatar");
  avatar.style.setProperty("--hue", hueFor(name));
  avatar.textContent = name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  $("#pfName").textContent = name;
  $("#pfHeadline").textContent = pr.Headline || "";
  $("#pfMeta").textContent = [pr.Location, pr["Member since"] && `Member since ${fmt(pr["Member since"], { month: "long", year: "numeric" })}`,
    pr["Looking for"] && `Looking for: ${pr["Looking for"]}`].filter(Boolean).join(" · ");
  $("#pfBio").textContent = pr.Bio || "";

  const misses = o.announcedSkips + o.silentMisses;
  $("#pfStats").innerHTML = [
    [`${o.rate}%`, "Follow-through", `${o.done} of ${o.scheduled} scheduled sessions`],
    [`${o.onTimeRate}%`, "Started on time", "within an hour of the plan"],
    [o.longestStreak, "Longest streak", "sessions in a row, one habit"],
    [`${o.announcedSkips}/${misses}`, "Misses flagged ahead", "told the reminder bot why"],
    [c.posts, "Shared publicly", `${c.likes} likes · ${c.commentsGiven} comments given`],
  ].map(([b, label, small]) => `<li class="pf-stat"><b>${esc(b)}</b><span>${esc(label)}</span><small>${esc(small)}</small></li>`).join("");

  renderChart();
  renderPartner();
  renderHabits();
  renderActivity();
}

function renderChart() {
  $("#pfWeeklyNote").textContent = `${fmt(stats.start)} – ${fmt(stats.end)} · % of scheduled sessions logged`;
  const partner = partnership?.partnership;
  weeklyChart($("#pfChart"), stats.weeks, {
    end: stats.end,
    marker: partner && partner.since > stats.start ? { date: partner.since, label: `Partnered with ${partnership.partnerName.split(" ")[0]}` } : null,
  });
}

// The member's accountability partner, if they have one: before/after follow-through and how
// they respond to nudges. Data from demo/partners/partnerships.md.
function renderPartner() {
  const box = $("#pfPartner");
  if (!partnership) { box.hidden = true; return; }
  const { me, partnerName, partnerSlug, partnership: ps } = partnership;
  const first = (portfolio.profile.Name || "").split(" ")[0];
  box.hidden = false;
  box.querySelector(".pf-partner__body").innerHTML = `
    <p>${esc(first)} has kept these habits with <a class="pf-link" href="/p/${esc(partnerSlug)}">${esc(partnerName)}</a>
      since ${esc(fmt(ps.since, { month: "long", day: "numeric" }))}. Partners see each other's check-ins for
      ${esc(ps.shared.map((h) => HABIT_NAMES[h] || h).join(" and "))}, and nudge when one is missing.</p>
    <ul class="pf-partner__facts">
      <li><b>${me.before.rate}% → ${me.after.rate}%</b><span>follow-through before → since partnering</span></li>
      <li><b>${me.nudgesAnswered}/${me.nudgesReceived}</b><span>nudges followed by a check-in${me.medianMinutes != null ? `, median ${me.medianMinutes} min later` : ""}</span></li>
      <li><b>${me.nudgesSent}</b><span>nudges sent to ${esc(partnerName.split(" ")[0])}</span></li>
    </ul>`;
}

function renderHabits() {
  $("#pfHabits").innerHTML = stats.habits.map((h) => `
    <article class="pf-habit" style="--hue:${HUES[h.habit] ?? 200}">
      <div class="pf-habit__top">
        <h3 class="pf-habit__name">${esc(h.name)}</h3>
        <span class="pf-habit__rate">${h.rate}%</span>
      </div>
      <p class="pf-habit__statement">“${esc(h.statement)}”</p>
      <div class="pf-meter" role="img" aria-label="${h.done} of ${h.scheduled} sessions"><i style="width:${h.rate}%"></i></div>
      <p class="pf-habit__facts">
        <span><b>${h.done}/${h.scheduled}</b> sessions</span>
        <span><b>${h.onTimeRate}%</b> on time</span>
        <span>best streak <b>${h.longestStreak}</b></span>
        <span>current <b>${h.currentStreak}</b></span>
        ${h.skipped ? `<span><b>${h.skipped}</b> flagged ahead</span>` : ""}
      </p>
      <p class="pf-habit__progress">${esc(h.progress.line)}</p>
    </article>`).join("");
}

function renderActivity() {
  const posts = Object.fromEntries(portfolio.posts.map((p) => [p.id, p]));
  const recent = [...portfolio.checkins].sort((a, b) => (b.date + b.logged).localeCompare(a.date + a.logged)).slice(0, 14);
  $("#pfActivity").innerHTML = recent.map((c) => {
    const post = c.post && posts[c.post];
    return `<li class="pf-item">
      <span class="pf-item__date">${esc(fmt(c.date, { weekday: "short", month: "short", day: "numeric" }))}<br>${esc(c.logged)}</span>
      <div>
        <p><span class="pf-chip" style="--hue:${HUES[c.habit] ?? 200}">${esc(HABIT_NAMES[c.habit] || c.habit)}</span><span class="pf-item__summary">${esc(habitSummary(c))}</span></p>
        ${c.reflection ? `<p class="pf-item__reflection">${esc(c.reflection)}</p>` : ""}
      </div>
      <span class="pf-item__post">${post ? `Shared · ${post.likes} likes${post.comments.length ? ` · ${post.comments.length} comment${post.comments.length === 1 ? "" : "s"}` : ""}` : "Private"}</span>
    </li>`;
  }).join("");
}

/* ---------- Summary drawer ---------- */

const STEPS = () => [
  `Reading ${portfolio.checkins.length} check-ins and ${portfolio.posts.length} posts`,
  "Checking follow-through, timing and streaks",
  "Writing the summary",
];

function renderLoading(active) {
  $("#pfSummary").innerHTML = `
    <div class="pf-loading">
      ${STEPS().map((s, i) => `<p class="pf-loading__step${i < active ? " is-done" : i === active ? " is-active" : ""}">${esc(s)}</p>`).join("")}
      <div class="pf-skeleton" aria-hidden="true"><i style="width:40%"></i><i style="width:90%"></i><i style="width:80%"></i><i style="width:85%"></i><i style="width:60%"></i></div>
    </div>`;
}

function renderSummary({ summary: s, source, model, generatedAt, notice }) {
  const first = (portfolio.profile.Name || "").split(" ")[0] || "this member";
  const items = (xs) => (xs || []).map((x) => `<li><b>${esc(x.point)}</b><span>${esc(x.evidence)}</span></li>`).join("");
  const when = generatedAt ? new Date(generatedAt).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }) : "";
  $("#pfSummary").innerHTML = `
    <div class="pf-sum">
      ${notice ? `<p class="pf-sum__notice" role="note">${esc(notice)}</p>` : ""}
      <span class="pf-sum__rating">
        <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M10 1.5l2.6 5.5 6 .7-4.4 4.1 1.2 5.9L10 14.8l-5.4 2.9 1.2-5.9L1.4 7.7l6-.7z"/></svg>
        Consistency: ${esc(s.rating)}
      </span>
      <p class="pf-sum__headline">${esc(s.headline)}</p>
      <p class="pf-sum__overview">${esc(s.overview)}</p>
      <h3>Strengths</h3>
      <ul class="pf-sum__list">${items(s.strengths)}</ul>
      <h3>Worth a closer look</h3>
      <ul class="pf-sum__list is-watch">${items(s.watch_outs)}</ul>
      <h3>How ${esc(first)} works</h3>
      <div class="pf-sum__chips">${(s.work_style || []).map((w) => `<span>${esc(w)}</span>`).join("")}</div>
      <h3>Questions to ask</h3>
      <ol class="pf-sum__questions">${(s.interview_questions || []).map((q) => `<li>${esc(q)}</li>`).join("")}</ol>
      <p class="pf-sum__foot">
        ${source === "ai" ? `Written by AI (${esc(model)})` : "Built by rules, not AI,"} from ${portfolio.checkins.length} check-ins,
        ${esc(fmt(stats.start))} – ${esc(fmt(stats.end, { month: "short", day: "numeric", year: "numeric" }))}.${when ? ` Generated ${esc(when)}.` : ""}
        The numbers are computed exactly; the wording can be wrong, so check it against the record on this page.
      </p>
    </div>`;
}

async function openSummary() {
  const drawer = $("#pfDrawer");
  if (!drawer.open) drawer.showModal();
  if (summaryResult) return renderSummary(summaryResult);

  let step = 0;
  renderLoading(step);
  const ticker = setInterval(() => { if (step < 2) renderLoading(++step); }, 1400);
  const minWait = new Promise((r) => setTimeout(r, 2200)); // let the steps read, even on a cache hit
  try {
    const res = await fetch(`/api/portfolio/${encodeURIComponent(slug)}/summary`, { method: "POST" });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.summary) throw new Error(data?.message || `The summary service answered ${res.status}.`);
    await minWait;
    summaryResult = data;
  } catch (e) {
    await minWait;
    // Not cached, so the next click tries the AI again.
    clearInterval(ticker);
    return renderSummary({
      summary: fallbackSummary(portfolio, stats), source: "rules",
      notice: `The AI couldn't be reached (${e.message}) This is a rule-based stand-in built from the same numbers.`,
    });
  }
  clearInterval(ticker);
  renderSummary(summaryResult);
}

/* ---------- Boot ---------- */

async function loadPartnership() {
  const res = await fetch("/demo/partners/partnerships.md");
  if (!res.ok) return null;
  const { partnerships, messages } = parsePartnerships(await res.text());
  const ps = partnerships.find((x) => x.members.includes(slug));
  if (!ps) return null;
  const partnerSlug = ps.members.find((m) => m !== slug);
  const partnerRes = await fetch(`/demo/portfolios/${partnerSlug}.md`);
  if (!partnerRes.ok) return null;
  const bySlug = { [slug]: portfolio, [partnerSlug]: parsePortfolio(await partnerRes.text()) };
  const st = partnershipStats(ps, bySlug, withOutcomes(messages, bySlug));
  return { partnership: ps, partnerSlug, partnerName: bySlug[partnerSlug].profile.Name, me: st.people.find((p) => p.slug === slug) };
}

async function boot() {
  if (!/^[a-z0-9-]{1,64}$/.test(slug)) throw new Error("That portfolio address isn't valid.");
  const res = await fetch(`/demo/portfolios/${slug}.md`);
  if (!res.ok) throw new Error("No portfolio with that name.");
  portfolio = parsePortfolio(await res.text());
  if (!portfolio.checkins.length) throw new Error("This portfolio has no sessions yet.");
  stats = portfolioStats(portfolio);
  partnership = await loadPartnership().catch(() => null); // optional: the page works without it
  renderProfile();
  $("#pfLoading").hidden = true;
  $("#pfBody").hidden = false;
  $("#pf").setAttribute("aria-busy", "false");

  $("#pfSummarize").addEventListener("click", () => openSummary().catch((e) => toast(e.message)));
  $("#pfClose").addEventListener("click", () => $("#pfDrawer").close());
  // Clicking the backdrop closes the drawer.
  $("#pfDrawer").addEventListener("click", (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
  if (location.hash === "#summary") openSummary();
}

boot().catch((e) => {
  $("#pfLoading").textContent = e.message;
  $("#pf").setAttribute("aria-busy", "false");
});
