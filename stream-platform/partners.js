// Accountability partner prototype (partners.html). Demos the partner finder for one member
// (default Jordan Reyes) as of the day they searched, then jumps ahead to show the partnership:
// nudges, cheers, and what happened after each nudge. Data: demo/partners/*.md and
// demo/portfolios/*.md. The matching is rules (partners-data.js), not AI.
import { parsePortfolio, portfolioStats, parseTables, habitSummary, HABIT_NAMES } from "./portfolio-data.js";
import { memberFromPortfolio, parseMembers, findPartners, parsePartnerships, withOutcomes, partnershipStats, sharedSchedule, WEIGHTS, clock } from "./partners-data.js";
import { weeklyChart } from "./weekly-chart.js";

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const HUES = { leetcode: 150, gym: 0, reading: 265, poetry: 25 };
const hueFor = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
const initials = (name) => name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
const first = (name) => name.split(" ")[0];
const fmt = (iso, opts = { month: "short", day: "numeric" }) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", ...opts });
const minutes = (hhmm) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ICON = {
  ok: '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M4 10.5l4 4 8-9" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  warn: '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M10 3l8 14H2z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M10 8v4M10 14.5v.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  nudge: '<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M10 2.5a5 5 0 0 0-5 5v3L3.5 13h13L15 10.5v-3a5 5 0 0 0-5-5zM8 15.5a2 2 0 0 0 4 0" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>',
  cheer: '<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M10 17s-6.5-4-6.5-8.5A3.5 3.5 0 0 1 10 6.3a3.5 3.5 0 0 1 6.5 2.2C16.5 13 10 17 10 17z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>',
  note: '<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M3 4.5h14v9H8l-4 3v-3H3z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>',
};

// partners.html?u=<slug> (/partners/<slug> redirects here, vercel.json).
const slug = (new URLSearchParams(location.search).get("u") || "jordan-reyes").toLowerCase();

const S = {}; // loaded data: portfolios, members, partnerships, messages, asOf, seeker, result

async function text(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Couldn't load ${url.split("/").pop()}.`);
  return res.text();
}

async function load() {
  if (!/^[a-z0-9-]{1,64}$/.test(slug)) throw new Error("That address isn't valid.");
  const [membersMd, partnersMd] = await Promise.all([text("/demo/partners/members.md"), text("/demo/partners/partnerships.md")]);
  const withPortfolio = (parseTables(membersMd)["Members with a full portfolio"] || []).map((r) => r.Slug);
  const slugs = [...new Set([slug, ...withPortfolio])];
  const files = await Promise.all(slugs.map((s) => text(`/demo/portfolios/${s}.md`).catch(() => null)));
  S.portfolios = {};
  slugs.forEach((s, i) => { if (files[i]) S.portfolios[s] = parsePortfolio(files[i]); });
  if (!S.portfolios[slug]) throw new Error("No member with that name.");

  const { partnerships, messages } = parsePartnerships(partnersMd);
  S.partnerships = partnerships;
  S.messages = withOutcomes(messages, S.portfolios);
  S.partnership = partnerships.find((p) => p.members.includes(slug)) || null;
  // The demo is set on the day the member searched: the day before the partnership started.
  const lastDay = S.portfolios[slug].checkins.map((c) => c.date).sort().pop();
  S.asOf = S.partnership ? new Date(new Date(`${S.partnership.since}T00:00:00Z`).getTime() - 864e5).toISOString().slice(0, 10) : lastDay;
  S.seeker = memberFromPortfolio(S.portfolios[slug], S.asOf, partnerships);
  S.members = [
    ...parseMembers(membersMd),
    ...Object.values(S.portfolios).filter((p) => p.profile.Slug !== slug).map((p) => memberFromPortfolio(p, S.asOf, partnerships)),
  ];
}

/* ---------- Stage 0: the seeker ---------- */

function renderMe() {
  const p = S.portfolios[slug], name = p.profile.Name;
  document.title = `${first(name)}: find an accountability partner · WhatIfThatsThePoint.com`;
  $("#ptClock").textContent = `Demo · it's ${fmt(S.asOf, { weekday: "long", month: "long", day: "numeric", year: "numeric" })}`;
  const av = $("#ptAvatar");
  av.style.setProperty("--hue", hueFor(name));
  av.textContent = initials(name);
  $("#ptName").textContent = name;
  $("#ptMeta").innerHTML = `${esc(p.profile.Location)} · <a class="pf-link" href="portfolio.html?u=${esc(slug)}">Portfolio</a>`;

  const from = new Date(new Date(`${S.asOf}T00:00:00Z`).getTime() - 27 * 864e5).toISOString().slice(0, 10);
  const o = portfolioStats(p, { from, to: S.asOf }).overall;
  $("#ptMeStats").innerHTML = [
    [`${o.rate}%`, "sessions kept", "last 4 weeks"],
    [o.silentMisses, "missed without a word", "no skip, no check-in"],
    [`${o.onTimeRate}%`, "started on time", "within an hour"],
  ].map(([b, l, s]) => `<li><b>${esc(b)}</b><span>${esc(l)}</span><small>${esc(s)}</small></li>`).join("");

  $("#ptCommitments").innerHTML = p.commitments.map((c) => `
    <article class="pf-habit" style="--hue:${HUES[c.habit] ?? 200}">
      <div class="pf-habit__top"><h3 class="pf-habit__name">${esc(HABIT_NAMES[c.habit] || c.habit)}</h3>
        <span class="muted">${esc(clock(minutes(c.time)))}, ${esc(c.days.length === 7 ? "every day" : c.days.map((d) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d]).join(", "))}</span></div>
      <p class="pf-habit__statement">“${esc(c.statement)}”</p>
    </article>`).join("");
}

/* ---------- Stage 1: search + results ---------- */

async function find({ instant = false } = {}) {
  const box = $("#ptResults");
  box.hidden = false;
  $("#ptFind").disabled = true;
  S.result = findPartners(S.seeker, S.members, S.asOf);
  if (!instant) {
    const habits = S.seeker.habits.map((h) => HABIT_NAMES[h.habit] || h.habit).join(" or ");
    const steps = [
      `Looking at ${S.result.considered} members who keep ${habits}`,
      `Comparing schedules in your time zone (${S.seeker.tz.split("/").pop().replace(/_/g, " ")})`,
      "Checking who keeps their own commitments and is active",
    ];
    box.scrollIntoView({ behavior: "smooth", block: "start" });
    for (let i = 0; i <= steps.length; i++) {
      box.innerHTML = `<h2 class="today__h2">Finding your partner…</h2><div class="pt-searching">${steps.map((s, j) =>
        `<p class="pf-loading__step${j < i ? " is-done" : j === i ? " is-active" : ""}">${esc(s)}</p>`).join("")}</div>`;
      if (i < steps.length) await sleep(900);
    }
  }
  renderResults();
}

function breakdown(parts) {
  const rows = [["habits", "Habits in common"], ["schedule", "Same days and times"], ["reliability", "Keeps their commitments"], ["activity", "Recently active"]];
  return `<dl class="pt-breakdown">${rows.map(([k, label]) => `
    <div><dt>${label}</dt><dd><span class="pt-meter" aria-hidden="true"><i style="width:${(parts[k] / WEIGHTS[k]) * 100}%"></i></span>
      <b>${Math.round(parts[k])}</b><small>/${WEIGHTS[k]}</small></dd></div>`).join("")}</dl>`;
}

const reasonList = (m, max = 99) => `
  <ul class="pt-reasons">
    ${m.reasons.slice(0, max).map((r) => `<li class="is-good">${ICON.ok}<span>${esc(r)}</span></li>`).join("")}
    ${m.cautions.slice(0, max).map((r) => `<li class="is-caution">${ICON.warn}<span>${esc(r)}</span></li>`).join("")}
  </ul>`;

function renderResults() {
  const { matches, considered, notLooking, noOverlap } = S.result;
  const box = $("#ptResults");
  if (!matches.length) { box.innerHTML = `<p class="muted">Nobody keeps the same habits yet. We'll let you know when someone does.</p>`; return; }
  const [best, ...rest] = matches;
  const m = best.member, me = first(S.seeker.name), them = first(m.name);
  const sched = sharedSchedule(S.seeker, m, S.asOf);
  box.innerHTML = `
    <h2 class="today__h2">Your best match</h2>
    <article class="pt-match" aria-labelledby="ptBestName">
      <header class="pt-match__head">
        <div class="pf-avatar pt-avatar" style="--hue:${hueFor(m.name)}" aria-hidden="true">${esc(initials(m.name))}</div>
        <div>
          <h3 class="pt-match__name" id="ptBestName">${esc(m.name)}</h3>
          <p class="muted">${esc(m.location)}${m.hasPortfolio ? ` · <a class="pf-link" href="portfolio.html?u=${esc(m.slug)}">Portfolio</a>` : ""}</p>
        </div>
        <div class="pt-score" aria-label="${best.score} out of 100 match"><b>${best.score}</b><span>match</span></div>
      </header>
      <div class="pt-match__cols">
        <div>
          <h4 class="pt-h4">Why ${esc(them)}</h4>
          ${reasonList(best)}
          <h4 class="pt-h4">Your schedules</h4>
          <table class="pt-sched">
            <thead><tr><th scope="col">Habit</th><th scope="col">${esc(me)}</th><th scope="col">${esc(them)} (your time)</th></tr></thead>
            <tbody>${sched.map((r) => `<tr><th scope="row"><span class="pf-chip" style="--hue:${HUES[r.habit] ?? 200}">${esc(HABIT_NAMES[r.habit] || r.habit)}</span></th><td>${esc(r.mine)}</td><td>${esc(r.theirs)}</td></tr>`).join("")}</tbody>
          </table>
        </div>
        <div>
          <h4 class="pt-h4">How the score adds up</h4>
          ${breakdown(best.parts)}
        </div>
      </div>
      <div class="pt-match__actions">
        <button class="btn btn--primary pf-cta" type="button" id="ptRequestBtn">Send ${esc(them)} a partner request</button>
        <span class="muted">${esc(them)} sees your commitments and your last 4 weeks before saying yes.</span>
      </div>
    </article>

    ${rest.length ? `<h3 class="pt-others__title">Other good fits</h3>
    <ol class="pt-others">${rest.map((x) => `
      <li class="pt-other">
        <span class="pt-other__score" aria-label="${x.score} out of 100">${x.score}</span>
        <div class="pf-avatar pt-avatar pt-avatar--sm" style="--hue:${hueFor(x.member.name)}" aria-hidden="true">${esc(initials(x.member.name))}</div>
        <div class="pt-other__text"><b>${esc(x.member.name)}</b> <span class="muted">${esc(x.member.location)}</span>${reasonList(x, 2)}</div>
      </li>`).join("")}</ol>` : ""}
    <p class="muted pt-footnote">Compared ${considered} members.${notLooking ? ` Skipped ${notLooking} not looking for a partner` : ""}${noOverlap ? `${notLooking ? " and" : " Skipped"} ${noOverlap} with no habits in common` : ""}${notLooking || noOverlap ? "." : ""} Scores come from rules you can see above, not AI.</p>`;
  $("#ptRequestBtn").addEventListener("click", () => request(best));
}

/* ---------- Stage 2: request ---------- */

async function request(best, { instant = false } = {}) {
  const box = $("#ptRequest");
  box.hidden = false;
  const btn = $("#ptRequestBtn");
  if (btn) { btn.disabled = true; btn.textContent = "Request sent"; }
  const m = best.member;
  const notes = S.messages.filter((x) => x.kind === "note" && x.date === S.asOf
    && [slug, m.slug].includes(x.from) && [slug, m.slug].includes(x.to));
  const sent = notes.find((x) => x.from === slug) || { time: "21:00", body: `Hi ${first(m.name)}! Want to keep each other honest?` };
  const reply = notes.find((x) => x.from === m.slug);
  const bubble = (x, mine) => `<div class="pt-bubble${mine ? " is-mine" : ""}"><p>${esc(x.body)}</p><small>${esc(mine ? first(S.seeker.name) : first(m.name))} · ${esc(clock(minutes(x.time)))}</small></div>`;

  box.innerHTML = `<h2 class="today__h2">Partner request</h2><div class="pt-chat" id="ptChat">${bubble(sent, true)}</div>`;
  if (!instant) { box.scrollIntoView({ behavior: "smooth", block: "start" }); await sleep(1300); }
  if (reply) {
    $("#ptChat").insertAdjacentHTML("beforeend", `<p class="pt-accepted">${ICON.ok} ${esc(first(m.name))} accepted. You're partners from ${esc(fmt(S.partnership?.since || S.asOf, { weekday: "long", month: "short", day: "numeric" }))}.</p>${bubble(reply, false)}`);
  }
  if (!S.partnership) return;
  box.insertAdjacentHTML("beforeend", `<button class="btn btn--secondary pt-jump" type="button" id="ptJump">Jump ahead 30 days →</button>`);
  $("#ptJump").addEventListener("click", () => { $("#ptJump").remove(); partnered(); });
}

/* ---------- Stage 3: 30 days later ---------- */

function partnered({ instant = false } = {}) {
  const box = $("#ptPartnered");
  box.hidden = false;
  const ps = S.partnership;
  const stats = partnershipStats(ps, S.portfolios, S.messages);
  const [me, other] = [stats.people.find((p) => p.slug === slug), stats.people.find((p) => p.slug !== slug)];

  const personCard = (p, partner) => `
    <article class="pt-person">
      <header><div class="pf-avatar pt-avatar pt-avatar--sm" style="--hue:${hueFor(p.name)}" aria-hidden="true">${esc(initials(p.name))}</div><h3>${esc(p.name)}</h3></header>
      <p class="pt-person__delta"><span>${p.before.rate}%</span><span aria-hidden="true">→</span><b>${p.after.rate}%</b></p>
      <p class="muted">sessions kept: before partnering → since</p>
      <ul class="pt-person__facts">
        <li><b>${p.nudgesAnswered} of ${p.nudgesReceived}</b> nudges from ${esc(first(partner.name))} followed by a check-in${p.medianMinutes != null ? `, median <b>${p.medianMinutes} min</b> later` : ""}</li>
        <li><b>${p.nudgesSent}</b> nudges and <b>${p.cheersSent}</b> cheers sent</li>
        <li>On time: <b>${p.before.onTimeRate}% → ${p.after.onTimeRate}%</b></li>
      </ul>
    </article>`;

  const byDate = S.messages.filter((x) => ps.members.includes(x.from) && ps.members.includes(x.to) && x.date >= S.asOf);
  const lastDate = byDate.map((x) => x.date).sort().pop() || ps.since;
  $("#ptClock").textContent = `Demo · ${stats.days} days later, ${fmt(lastDate, { month: "long", day: "numeric", year: "numeric" })}`;
  const nameOf = (s) => first(S.portfolios[s]?.profile.Name || s);
  const item = (x) => {
    const when = `${fmt(x.date, { weekday: "short", month: "short", day: "numeric" })} · ${clock(minutes(x.time))}`;
    const habit = x.habit ? `<span class="pf-chip" style="--hue:${HUES[x.habit] ?? 200}">${esc(HABIT_NAMES[x.habit] || x.habit)}</span>` : "";
    const verb = { nudge: "nudged", cheer: "cheered", note: "wrote to" }[x.kind] || x.kind;
    let outcome = "";
    if (x.kind === "nudge") {
      outcome = x.outcome.checkedIn
        ? `<p class="pt-outcome is-good">${ICON.ok}<span><b>${esc(nameOf(x.to))} checked in ${x.outcome.minutesLater} min later:</b> ${esc(habitSummary(x.outcome.checkin))}${x.outcome.checkin.reflection ? ` <i>“${esc(x.outcome.checkin.reflection)}”</i>` : ""}</span></p>`
        : `<p class="pt-outcome is-miss">${ICON.warn}<span><b>No check-in that day.</b></span></p>`;
    }
    return `<li class="pt-msg is-${esc(x.kind)}">
      <span class="pt-msg__icon">${ICON[x.kind] || ICON.note}</span>
      <div>
        <p class="pt-msg__head"><b>${esc(nameOf(x.from))}</b> ${verb} <b>${esc(nameOf(x.to))}</b> ${habit} <span class="muted">${esc(when)}</span></p>
        <p class="pt-msg__body">“${esc(x.body)}”</p>
        ${outcome}
      </div>
    </li>`;
  };

  box.innerHTML = `
    <div class="pt-later">
      <p class="eyebrow">${stats.days} days later</p>
      <h2 class="pt-later__title">${esc(first(me.name))} and ${esc(first(other.name))} kept each other honest</h2>
      <p class="muted">Partners since ${esc(fmt(ps.since, { month: "long", day: "numeric" }))} for ${esc(ps.shared.map((h) => HABIT_NAMES[h] || h).join(" and "))}. A partner can nudge once a shared session is 20 minutes late with no check-in.</p>
    </div>
    <div class="pt-people">${personCard(me, other)}${personCard(other, me)}</div>

    <div class="pf-section">
      <div class="pf-section__head">
        <h2 class="today__h2">${esc(first(me.name))}'s sessions kept, week by week</h2>
        <p class="muted">${esc(fmt(S.portfolios[slug].commitments[0].since))} – ${esc(fmt(lastDate))} · % of scheduled sessions logged</p>
      </div>
      <div class="pf-chart" id="ptChart"></div>
    </div>

    <div class="pf-section">
      <h2 class="today__h2">Every nudge and what happened next</h2>
      <ol class="pt-timeline">${byDate.map(item).join("")}</ol>
    </div>`;
  const ws = portfolioStats(S.portfolios[slug]);
  weeklyChart($("#ptChart"), ws.weeks, { end: ws.end, marker: { date: ps.since, label: `Partnered with ${first(other.name)}` } });
  if (!instant) box.scrollIntoView({ behavior: "smooth", block: "start" });
}

/* ---------- Boot ---------- */

async function boot() {
  await load();
  renderMe();
  $("#ptLoading").hidden = true;
  $("#ptBody").hidden = false;
  $("#pt").setAttribute("aria-busy", "false");
  $("#ptFind").addEventListener("click", () => find());
  // #results / #partnered jump straight to a stage (handy when presenting).
  if (location.hash === "#results" || location.hash === "#partnered") {
    await find({ instant: true });
    if (location.hash === "#partnered" && S.partnership) {
      await request(S.result.matches[0], { instant: true });
      $("#ptJump")?.remove();
      partnered({ instant: true });
    }
  }
}

boot().catch((e) => {
  $("#ptLoading").textContent = e.message;
  $("#pt").setAttribute("aria-busy", "false");
});
