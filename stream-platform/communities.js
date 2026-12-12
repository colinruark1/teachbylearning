// Communities — one per skill (SKILLS in skills.js). Each has members streaming themselves
// learning (LIVE_STREAMS), a progress feed sorted by popularity, a discussion forum, and
// groups (groups.js). The hub lets members request new communities and upvote requests
// (REQUESTS); a request that reaches REQUEST_GOAL is ready to open as a new SKILLS entry.
//
// Posts live on the server (api/communities.js): ones written here and check-ins shared from
// Today. Each has an audience (audience.js): public, unlisted or private, plus any of the
// author's groups. Posts saved in this browser by older versions still show, marked "Only on
// this device". Joins and requests are still browser-local (localStorage). Replace
// `LIVE_STREAMS` with the streaming backend. Strava is real: /api/strava (api/strava.js)
// handles OAuth and lists the signed-in user's own activities.
//
// Routes (hash): #skill=<id>&tab=progress|forum|groups&sub=&sort=new&thread=<postId>,
// #group=<id>&tab=… and #invite=<code> (groups.js), #post=<id> (one post, e.g. an unlisted one).

const $ = (sel, root = document) => root.querySelector(sel);
const main = $("#learnMain");

const ME = { user: "You", hue: 28 };
const HOUR = 36e5;
const ago = (h) => Date.now() - h * HOUR;
const uid = () => Math.random().toString(36).slice(2, 10);
const MAX_MEDIA = 4;

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const avatar = (user, hue, cls = "") =>
  `<span class="channel__avatar ${cls}" style="--hue:${hue}" aria-hidden="true">${esc(user[0])}</span>`;

function timeAgo(t) {
  const m = (Date.now() - t) / 60000;
  if (m < 1) return "just now";
  if (m < 60) return `${Math.floor(m)}m ago`;
  if (m < 1440) return `${Math.floor(m / 60)}h ago`;
  if (m < 10080) return `${Math.floor(m / 1440)}d ago`;
  return new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
const fmtMinutes = (m) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m}m`);
const fmtDuration = (sec) => {
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}h ${m}m` : `${m}m ${String(s).padStart(2, "0")}s`;
};
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const replies = (n) => `${n} ${n === 1 ? "reply" : "replies"}`;
const lastActivity = (p) => Math.max(p.t, ...p.comments.map((c) => c.t));
const skillById = (id) => SKILLS.find((s) => s.id === id);

const ICONS = {
  heart: ico('<path d="M10 16.5S3 12.4 3 7.6A3.5 3.5 0 0 1 10 6a3.5 3.5 0 0 1 7 1.6c0 4.8-7 8.9-7 8.9z"/>'),
  comment: ico('<path d="M3 4h14v9H8.5L5 16v-3H3z"/>'),
  clock: ico('<circle cx="10" cy="10" r="7"/><path d="M10 6v4l2.5 2"/>'),
  media: ico('<rect x="2.5" y="4" width="15" height="12" rx="1.5"/><circle cx="7" cy="8.5" r="1.5"/><path d="M17.5 13l-4-4-7 7"/>'),
  play: ico('<path d="M7 5l8 5-8 5z"/>'),
  pulse: ico('<path d="M2 10h3.5l2-5 4 10 2-5H18"/>'),
  trash: ico('<path d="M4 6h12M8 6V4h4v2M5.5 6l1 11h7l1-11"/>'),
  grid: ico('<rect x="3" y="3" width="6" height="6" rx="1"/><rect x="11" y="3" width="6" height="6" rx="1"/><rect x="3" y="11" width="6" height="6" rx="1"/><rect x="11" y="11" width="6" height="6" rx="1"/>'),
  text: ico('<path d="M4 5h12M4 9h12M4 13h8"/>'),
  up: ico('<path d="M5 12l5-5 5 5"/>'),
  live: ico('<circle cx="10" cy="10" r="2"/><path d="M6.5 6.5a5 5 0 0 0 0 7M13.5 6.5a5 5 0 0 1 0 7M4 4a8.5 8.5 0 0 0 0 12M16 4a8.5 8.5 0 0 1 0 12"/>'),
  link: ico('<path d="M8.5 11.5a3.5 3.5 0 0 0 5 0l2.5-2.5a3.5 3.5 0 0 0-5-5l-1 1"/><path d="M11.5 8.5a3.5 3.5 0 0 0-5 0L4 11a3.5 3.5 0 0 0 5 5l1-1"/>'),
  pin: ico('<path d="M7 3h6M8 3v5l-3 3.5h10L12 8V3M10 11.5V17"/>'),
  device: ico('<rect x="3" y="4" width="14" height="9.5" rx="1"/><path d="M7 16.5h6M10 13.5v3"/>'),
};

// ---------- Live streams: members streaming themselves learning ----------
// Empty until the streaming backend exists. Shape: { skill, sub, user, hue, viewers, startedH, title }
// (startedH: hours since the stream went live).
const LIVE_STREAMS = [];
const liveIn = (skillId, sub) =>
  LIVE_STREAMS.filter((s) => s.skill === skillId && (!sub || s.sub === sub)).sort((a, b) => b.viewers - a.viewers);

// ---------- Community requests (the list of communities keeps growing from these) ----------
const REQUEST_GOAL = 250;
// Names of the old demo requests, removed from saved state by load().
const DEMO_REQUESTS = ["Coding", "Chess", "Gardening", "Woodworking", "Knitting"];

// "Popular": engagement that fades with age, so a great post from today beats an old one.
const score = (p) => (p.likes + 2 * p.comments.length) / Math.pow((Date.now() - p.t) / HOUR + 2, 0.6);
const byPopular = (a, b) => score(b) - score(a);

// ---------- Strava (via /api/strava, see api/strava.js) ----------
// null = not fetched yet; otherwise { configured, connected, athlete, activities, error? }.
let strava = null;
let stravaLoading = false;

async function loadStrava() {
  stravaLoading = true;
  refreshStrava();
  try {
    const res = await fetch("/api/strava/activities", { credentials: "same-origin" });
    const data = await res.json().catch(() => ({}));
    strava = res.ok ? data : { ...(strava || {}), activities: strava?.activities || [], error: data.message || "Couldn't reach Strava." };
  } catch {
    strava = { ...(strava || {}), activities: [], error: "Couldn't reach Strava. Check your connection." };
  }
  stravaLoading = false;
  refreshStrava();
}

// ---------- Store (localStorage, falls back to memory) ----------
const STORE_KEY = "tbl.learn.v1";

function load() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) {
      const saved = JSON.parse(raw);
      // Earlier versions seeded demo posts, comments and requests from made-up users. Keep only yours.
      if (!saved.real) {
        saved.posts = (saved.posts || [])
          .filter((p) => p.user === ME.user)
          .map((p) => ({ ...p, comments: p.comments.filter((c) => c.user === ME.user) }));
        saved.requests = (saved.requests || [])
          .filter((r) => r.voted && !DEMO_REQUESTS.includes(r.name))
          .map((r) => ({ ...r, votes: 1 }));
        saved.real = true;
      }
      saved.requests ??= [];
      return saved;
    }
  } catch {}
  return { posts: [], requests: [], real: true };
}

const state = load();

// ---------- Server posts (api/communities.js) ----------
// `shared` is the feed: public posts plus your own. Group feeds (groups.js) and single posts
// (#post=) are fetched separately. Every server post goes through upsert(), so the same post
// is one object wherever it shows and a like updates it everywhere. Ids are prefixed ("s12")
// so they can't collide with old browser-local posts.
let shared = [];
const postStore = new Map();
const allPosts = () => [...shared, ...state.posts];
const findPost = (id) => postStore.get(id) || state.posts.find((p) => p.id === id);
// Feeds show your own unlisted and private posts too (marked); showcases, counts and the
// leaderboard only count what everyone can see.
const isPublic = (p) => !p.server || p.visibility === "public";

async function communityApi(path, { method = "GET", body } = {}) {
  let res;
  try {
    res = await fetch(`/api/communities/${path}`, {
      method, credentials: "same-origin",
      headers: body === undefined ? {} : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error("Can't reach the server. Check your connection and try again.");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.message || `Request failed (${res.status})`);
  return data;
}

const fromServer = (p) => ({
  ...p, id: `s${p.id}`, serverId: p.id, server: true,
  media: p.photo
    ? [{ type: "image", label: "Proof photo", src: `/api/communities/posts/${p.id}/photo` }]
    : Array.from({ length: p.photos || 0 }, (_, i) => ({ type: "image", label: `Photo ${i + 1}`, src: `/api/communities/posts/${p.id}/media/${i}` })),
});

function upsert(raw) {
  const fresh = fromServer(raw);
  const known = postStore.get(fresh.id);
  if (known) return Object.assign(known, fresh);
  postStore.set(fresh.id, fresh);
  return fresh;
}

function forgetPost(p) {
  postStore.delete(p.id);
  shared = shared.filter((x) => x !== p);
  if (groupPage?.posts) groupPage.posts = groupPage.posts.filter((x) => x !== p);
}

// Earlier versions saved shared check-ins only in this browser (posts with a checkinId).
// Upload those once so everyone sees them, then drop the local copies.
async function uploadLocalCheckinPosts() {
  const local = state.posts.filter((p) => p.checkinId);
  if (!local.length) return;
  for (const p of local) {
    try {
      await communityApi("share", { method: "POST", body: { checkinId: p.checkinId, body: p.body } });
      state.posts = state.posts.filter((x) => x !== p);
    } catch (e) {
      // The check-in was deleted or its habit is now private: keep the local post as it was.
      if (!/doesn't exist|isn't shared/.test(e.message)) throw e;
      delete p.checkinId;
    }
  }
  persist();
}

// ---------- Community membership (api/communities.js `members`) ----------
let joined = [];        // ids of the communities you've joined
let memberCounts = {};  // community id → member count
const isJoined = (id) => joined.includes(id);
const setMembers = (m) => { joined = m.joined; memberCounts = m.counts; };

// Earlier versions saved joins only in this browser (state.joined). Join those on the
// server once, then drop the local list.
async function uploadLocalJoins() {
  const local = state.joined || [];
  for (const id of local) {
    if (!SKILLS.some((s) => s.id === id)) continue;
    setMembers(await communityApi(`members/${encodeURIComponent(id)}`, { method: "POST" }));
  }
  delete state.joined;
  if (local.length) persist();
}

async function loadMembers() {
  try {
    await uploadLocalJoins();
    setMembers(await communityApi("members"));
  } catch (e) {
    toast(`Couldn't load the communities you've joined. ${e.message}`);
  }
}

async function loadShared() {
  const groupsLoad = Audience.load().catch(() => []); // your groups, for the audience pickers
  const membersLoad = loadMembers();
  try {
    await uploadLocalCheckinPosts();
    shared = (await communityApi("posts")).posts.map(upsert);
  } catch (e) {
    toast(`Couldn't load community posts. ${e.message}`);
    await membersLoad;
    render();
    return;
  }
  await Promise.all([groupsLoad, membersLoad]);
  render();
}

// ---------- Daily challenges (written by admins, api/communities.js `challenges`) ----------
let challenges = {};     // community id → { title, body } for challengeDay
let challengeDay = null; // the local date they were loaded for

function localDay(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// Loads today's challenges, once per local day. Fills in only the challenge card, so a
// half-written post isn't lost. On failure the card stays hidden and the next visit retries.
async function loadChallenges() {
  const day = localDay();
  if (challengeDay === day) return;
  challengeDay = day;
  challenges = {};
  try {
    const r = await communityApi(`challenges?day=${day}`);
    if (challengeDay === day) challenges = r.challenges;
  } catch (e) {
    if (challengeDay === day) challengeDay = null;
    console.error("challenges:", e.message);
  }
  const el = $("#challengeSlot");
  if (el && view.skill) el.innerHTML = challengeHTML(view.skill);
}

function challengeHTML(s) {
  const c = challenges[s.id];
  if (!c) return "";
  return `<section class="challenge" aria-labelledby="challengeTitle">
    <p class="challenge__label">Today's challenge</p>
    <h2 class="challenge__title" id="challengeTitle">${esc(c.title)}</h2>
    ${c.body ? `<p class="challenge__body">${esc(c.body)}</p>` : ""}
    <button type="button" class="btn btn--primary" data-action="take-challenge">Share your response</button>
  </section>`;
}

// Goes to the Progress tab's composer, ready to type.
function focusComposer() {
  const field = main.querySelector('.composer[data-form="progress"] textarea');
  field?.scrollIntoView({ block: "center" });
  field?.focus({ preventScroll: true });
}

// Videos only live as session blob URLs (too big for localStorage), so drop them on save.
function persist() {
  const posts = state.posts.map((p) =>
    p.media.some((m) => m.session)
      ? { ...p, media: p.media.map((m) => (m.session ? { type: m.type, label: m.label, unsaved: true } : m)) }
      : p
  );
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({ ...state, posts }));
  } catch {
    toast("Couldn't save — browser storage is full. This change will be lost on reload.");
  }
}

// ---------- UI state ----------
// mode: hub | skill | group | invite | post. On a group page, `skill` is set once the group loads.
let view = { mode: "hub", skill: null, tab: "progress", sub: null, sort: "top" };
let query = ""; // hub search
let draft = { media: [], strava: null };
let stravaOpen = false;
const openComments = new Set();
const openThreads = new Set();

let toastTimer;
function toast(msg) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.add("is-shown");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("is-shown"), 3200);
}

// ---------- Components ----------
function mediaHTML(media) {
  if (!media?.length) return "";
  const items = media.slice(0, MAX_MEDIA);
  return `<div class="media media--${items.length}">${items
    .map((m) => {
      if (m.src) {
        return `<div class="media__item">${
          m.type === "video"
            ? `<video src="${m.src}" controls playsinline preload="metadata"></video>`
            : `<button type="button" class="media__open" data-action="view-photo" data-src="${esc(m.src)}" aria-label="View full size">
                 <img src="${m.src}" alt="${esc(m.label || "Uploaded photo")}" loading="lazy" /></button>`
        }</div>`;
      }
      return `<div class="media__item"><div class="media__placeholder">
          ${m.type === "video" ? ICONS.play : ICONS.media}
          <span>${esc(m.label)}</span>
          ${m.unsaved ? `<span class="media__note">Videos aren't stored in this demo</span>` : ""}
        </div></div>`;
    })
    .join("")}</div>`;
}

const pace = (a) => {
  if (/Ride$/.test(a.type)) return ["Speed", `${(a.distanceKm / (a.movingSec / 3600)).toFixed(1)} km/h`];
  const s = Math.round(a.movingSec / a.distanceKm);
  return ["Pace", `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")} /km`];
};
const activitySummary = (a) => `${a.distanceKm ? `${a.distanceKm.toFixed(1)} km · ` : ""}${fmtDuration(a.movingSec)}`;

// A closed, wobbly loop seeded per activity — stands in for the activity's map polyline.
function routeSVG(seed) {
  const p1 = seed * 1.7, p2 = seed * 2.3, pts = [];
  for (let i = 0; i <= 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    const r = 1 + 0.18 * Math.sin(3 * a + p1) + 0.1 * Math.sin(5 * a + p2);
    pts.push(`${(50 + Math.cos(a) * 40 * r).toFixed(1)},${(32 + Math.sin(a) * 22 * r).toFixed(1)}`);
  }
  const [sx, sy] = pts[0].split(",");
  return `<svg class="strava-card__route" viewBox="0 0 100 64" aria-hidden="true">
    <polyline points="${pts.join(" ")}" /><circle cx="${sx}" cy="${sy}" r="2.6" /></svg>`;
}

// The real route from Strava (points pre-fitted to the viewBox by lib/strava.js).
function realRouteSVG(points) {
  if (!/^[\d., -]+$/.test(points)) return "";
  const [sx, sy] = points.split(" ")[0].split(",");
  return `<svg class="strava-card__route" viewBox="0 0 100 64" aria-hidden="true">
    <polyline points="${points}" /><circle cx="${sx}" cy="${sy}" r="2.6" /></svg>`;
}

function stravaCard(a) {
  const stats = [];
  if (a.distanceKm) stats.push(["Distance", `${a.distanceKm.toFixed(1)} km`], pace(a));
  stats.push(["Time", fmtDuration(a.movingSec)]);
  if (a.elevM) stats.push(["Elevation", `${a.elevM} m`]);
  return `<div class="strava-card">
    <div class="strava-card__text">
      <p class="strava-card__head">${ICONS.pulse}${esc(a.type)} · synced from Strava</p>
      <p class="strava-card__name">${esc(a.name)}</p>
      <dl class="strava-card__stats">${stats.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>
      ${/^\d+$/.test(a.stravaId || "") ? `<a class="strava-card__link" href="https://www.strava.com/activities/${a.stravaId}" target="_blank" rel="noopener">View on Strava</a>` : ""}
    </div>
    ${a.route ? realRouteSVG(a.route) : a.distanceKm && a.seed != null ? routeSVG(a.seed) : ""}
  </div>`;
}

// The group whose page is open, if any (groups.js), for pins and admin tools on its posts.
const pageGroup = () => (view.mode === "group" ? groupPage?.data?.group || null : null);

function actionsHTML(p, { commentToggle = true } = {}) {
  const n = p.comments.length;
  const commentLabel = p.kind === "thread" ? replies(n) : plural(n, "comment");
  const g = pageGroup();
  return `<div class="post__actions">
    <button class="action ${p.liked ? "is-liked" : ""}" data-action="like" aria-pressed="${p.liked}" aria-label="Like (${p.likes})">
      ${ICONS.heart}<span>${p.likes}</span>
    </button>
    ${
      commentToggle
        ? `<button class="action" data-action="toggle-comments" aria-expanded="${openComments.has(p.id)}">${ICONS.comment}<span>${commentLabel}</span></button>`
        : `<span class="action action--static">${ICONS.comment}<span>${commentLabel}</span></span>`
    }
    ${p.server ? `<button class="action" data-action="copy-link" title="Copy a link to this post">${ICONS.link}<span>Link</span></button>` : ""}
    ${g?.isAdmin && p.server ? `<span class="post__admin">
      <button class="link-btn" data-action="group-pin">${p.pinned ? "Unpin" : "Pin"}</button> ·
      <button class="link-btn" data-action="group-remove-post">Remove from group</button></span>` : ""}
  </div>`;
}

// Who can see a post. Your own: a button that opens the audience dialog. Others': shown when
// it isn't plain public. Old browser-local posts say so.
function audienceHTML(p) {
  if (!p.server) return `<span class="audience-badge" title="Saved by an older version, only in this browser">${ICONS.device}<span>Only on this device</span></span>`;
  const names = p.groups.map((g) => g.name);
  if (p.mine) {
    return `<button class="audience-badge audience-badge--edit" data-action="audience" title="Change who can see this">${Audience.badge(p.visibility, names)}</button>`;
  }
  return p.visibility === "public" && !names.length ? "" : `<span class="audience-badge">${Audience.badge(p.visibility, names)}</span>`;
}

function commentsHTML(p) {
  return `<div class="comments">
    <ul class="comments__list">${p.comments
      .map(
        (cm) => `<li class="comment">
          ${avatar(cm.user, cm.hue, "channel__avatar--sm")}
          <div class="comment__bubble">
            <p class="comment__head"><strong>${esc(cm.user)}</strong><span>${timeAgo(cm.t)}</span>${
              p.server && (cm.mine || p.mine) ? `<button class="link-btn comment__delete" data-action="delete-comment" data-cid="${cm.id}">Delete</button>` : ""}</p>
            <p class="comment__body">${esc(cm.body)}</p>
          </div>
        </li>`
      )
      .join("")}</ul>
    <form class="comment-form" data-form="comment">
      ${avatar(ME.user, ME.hue, "channel__avatar--sm")}
      <input class="field" name="body" autocomplete="off" required maxlength="1000"
        placeholder="${p.kind === "thread" ? "Write a reply…" : "Add a comment…"}" aria-label="Comment" />
      <button class="btn btn--primary" type="submit">Send</button>
    </form>
  </div>`;
}

const mine = (p) => (p.server ? p.mine : p.user === ME.user);
const deleteBtn = (p) =>
  mine(p)
    ? `<button class="icon-btn post__delete" data-action="delete" aria-label="Delete post" title="Delete">${ICONS.trash}</button>`
    : "";

function postCard(p, showSkill = view.mode === "hub" || view.mode === "post") {
  const s = skillById(p.skill);
  return `<article class="post ${p.pinned && pageGroup() ? "is-pinned" : ""}" data-id="${p.id}">
    ${p.pinned && pageGroup() ? `<p class="post__pinned">${ICONS.pin}Pinned by the group's admins</p>` : ""}
    <header class="post__head">
      ${avatar(p.user, p.hue)}
      <div class="post__who">
        <p><strong>${esc(p.user)}</strong>${showSkill ? ` in <a href="${skillHref(s.id)}">${s.name}</a>` : ""}</p>
        <p class="post__meta">${esc(p.sub)} · ${timeAgo(p.t)}</p>
        ${audienceHTML(p)}
      </div>
      ${p.minutes ? `<span class="post__minutes" title="Time practiced">${ICONS.clock}${fmtMinutes(p.minutes)}</span>` : ""}
      ${deleteBtn(p)}
    </header>
    ${p.kind === "thread" ? `<p class="post__title">${esc(p.title)}</p>` : ""}
    ${p.body ? `<p class="post__body">${esc(p.body)}</p>` : ""}
    ${mediaHTML(p.media)}
    ${p.transcript ? `<p class="transcript">${esc(p.transcript)}</p>` : ""}
    ${p.strava ? stravaCard(p.strava) : ""}
    ${p.strava && p.server ? `<p class="post__note muted">Only you see the Strava activity: Strava only lets us show it to you.</p>` : ""}
    ${actionsHTML(p)}
    ${openComments.has(p.id) ? commentsHTML(p) : ""}
  </article>`;
}

function threadRow(p) {
  const open = openThreads.has(p.id);
  return `<li class="thread ${open ? "is-open" : ""}" data-id="${p.id}">
    <button class="thread__row" data-action="open-thread" aria-expanded="${open}">
      ${avatar(p.user, p.hue)}
      <span class="thread__main">
        <span class="thread__title">${esc(p.title)}</span>
        <span class="thread__meta">${esc(p.user)} · <span class="tag">${esc(p.sub)}</span> · ${timeAgo(lastActivity(p))}${
          p.pinned && pageGroup() ? ` · <span class="thread__pinned">${ICONS.pin}Pinned</span>` : ""}</span>
      </span>
      <span class="thread__stat" title="Replies">${ICONS.comment}${p.comments.length}</span>
      <span class="thread__stat ${p.liked ? "is-liked" : ""}" title="Likes">${ICONS.heart}${p.likes}</span>
    </button>
    ${
      open
        ? `<div class="thread__body">
            <div class="thread__toolbar"><span class="post__meta">Posted ${timeAgo(p.t)}</span>${audienceHTML(p)}<span class="composer__spacer"></span>${deleteBtn(p)}</div>
            ${p.body ? `<p class="post__body">${esc(p.body)}</p>` : ""}
            ${mediaHTML(p.media)}
            ${p.transcript ? `<p class="transcript">${esc(p.transcript)}</p>` : ""}
            ${actionsHTML(p, { commentToggle: false })}
            ${commentsHTML(p)}
          </div>`
        : ""
    }
  </li>`;
}

function attachmentsHTML() {
  const media = draft.media
    .map(
      (m, i) => `<div class="attachment">
        ${m.type === "video" ? `<video src="${m.src}" muted preload="metadata"></video><span class="attachment__badge">${ICONS.play}</span>` : `<img src="${m.src}" alt="" />`}
        <button type="button" class="attachment__remove" data-action="remove-media" data-i="${i}" aria-label="Remove ${esc(m.label)}">×</button>
      </div>`
    )
    .join("");
  const strava = draft.strava
    ? `<div class="attachment attachment--strava">
        ${ICONS.pulse}<span><strong>${esc(draft.strava.name)}</strong><br />${activitySummary(draft.strava)}</span>
        <button type="button" class="attachment__remove" data-action="remove-strava" aria-label="Remove Strava activity">×</button>
      </div>`
    : "";
  return media + strava;
}

function stravaPanelHTML() {
  if (!stravaOpen) return "";
  if (!strava) return `<div class="strava-panel"><p class="muted">Loading your Strava activities…</p></div>`;
  if (!strava.configured && !strava.error) {
    return `<div class="strava-panel"><p class="muted">Strava isn't set up on this server yet.</p></div>`;
  }
  if (!strava.connected && !strava.error) {
    return `<div class="strava-panel strava-panel--connect">
      <span class="strava-panel__logo">${ICONS.pulse}</span>
      <div class="strava-panel__text">
        <p><strong>Connect Strava</strong></p>
        <p class="muted">Import runs, rides and workouts straight into your progress posts.</p>
      </div>
      <a class="btn btn--strava" href="/api/strava/connect">Connect with Strava</a>
    </div>`;
  }
  const list = strava.activities || [];
  return `<div class="strava-panel">
    <p class="strava-panel__title">${strava.athlete ? `${esc(strava.athlete)}'s recent activities` : "Recent Strava activities"}
      <span>
        <button type="button" class="link-btn" data-action="strava-refresh" ${stravaLoading ? "disabled" : ""}>${stravaLoading ? "Loading…" : "Refresh"}</button>
        · <button type="button" class="link-btn" data-action="strava-disconnect">Disconnect</button>
      </span></p>
    ${strava.error ? `<p class="muted">${esc(strava.error)}</p>` : ""}
    ${!list.length && !strava.error ? `<p class="muted">No activities yet. Record one on Strava, then hit Refresh.</p>` : ""}
    <ul>${list.map(
      (a, i) => `<li><button type="button" class="strava-pick" data-action="strava-attach" data-i="${i}">
        <span class="strava-pick__type">${esc(a.type)}</span>
        <span class="strava-pick__name">${esc(a.name)}</span>
        <span class="muted">${activitySummary(a)} · ${timeAgo(a.t)}</span>
      </button></li>`
    ).join("")}</ul>
    <p class="strava-panel__powered">Powered by Strava</p>
  </div>`;
}

// Who a new post goes to: on a group's page, that group (private by default); elsewhere the
// last audience used in this community, else public.
function composerAudience(s) {
  const groups = Audience.postable(s.id);
  const g = pageGroup();
  const value = g ? { visibility: "private", groups: [g.id] }
    : Audience.valid(Audience.recall(`skill.${s.id}`), groups) || { visibility: "public", groups: [] };
  return Audience.html(value, groups, s);
}

function progressComposer(s, sub) {
  return `<form class="composer" data-form="progress">
    <div class="composer__main">
      ${avatar(ME.user, ME.hue)}
      <textarea class="field" name="body" rows="3" maxlength="4000" aria-label="Progress update"
        placeholder="Share your ${esc(s.name.toLowerCase())} progress — what did you practice, what clicked, what's still hard?"></textarea>
    </div>
    <div class="attachments" id="attachments">${attachmentsHTML()}</div>
    ${s.watermark ? Watermark.html() : ""}
    ${s.strava ? `<div id="stravaSlot">${stravaPanelHTML()}</div>` : ""}
    ${composerAudience(s)}
    <div class="composer__bar">
      <select class="field" name="sub" aria-label="Topic">${s.subs
        .map((t) => `<option ${t === sub ? "selected" : ""}>${esc(t)}</option>`)
        .join("")}</select>
      <label class="composer__minutes"><input class="field" name="minutes" type="number" min="1" max="1440" placeholder="0" /> min practiced</label>
      <span class="composer__spacer"></span>
      <button type="button" class="composer__tool" data-action="pick-media" title="Add photos">${ICONS.media}<span>Photos</span></button>
      ${
        s.strava
          ? `<button type="button" class="composer__tool composer__tool--strava" data-action="strava-toggle" aria-expanded="${stravaOpen}">${ICONS.pulse}<span>Strava</span></button>`
          : ""
      }
      <button class="btn btn--primary" type="submit">Post</button>
    </div>
  </form>`;
}

function threadComposer(s, sub) {
  return `<form class="composer composer--thread" data-form="thread">
    <input class="field composer__title" name="title" required maxlength="140" aria-label="Discussion title"
      placeholder="Start a discussion — ask a question or share a tip" />
    <textarea class="field" name="body" rows="3" maxlength="4000" aria-label="Details" placeholder="Add details (optional)"></textarea>
    ${composerAudience(s)}
    <div class="composer__bar">
      <select class="field" name="sub" aria-label="Topic">${s.subs
        .map((t) => `<option ${t === sub ? "selected" : ""}>${esc(t)}</option>`)
        .join("")}</select>
      <span class="composer__spacer"></span>
      <button class="btn btn--primary" type="submit">Post discussion</button>
    </div>
  </form>`;
}

function topLearnersHTML(s) {
  const since = ago(7 * 24);
  const totals = {};
  allPosts()
    .filter((p) => isPublic(p) && p.skill === s.id && p.minutes && p.t > since)
    .forEach((p) => {
      (totals[p.user] ??= { user: p.user, hue: p.hue, min: 0 }).min += p.minutes;
    });
  const rows = Object.values(totals).sort((a, b) => b.min - a.min).slice(0, 5);
  return `<section class="panel">
    <h2 class="panel__title">Most practice this week</h2>
    ${
      rows.length
        ? `<ol class="leaders">${rows
            .map((r) => `<li>${avatar(r.user, r.hue, "channel__avatar--sm")}<span class="leaders__name">${esc(r.user)}</span><span class="muted">${fmtMinutes(r.min)}</span></li>`)
            .join("")}</ol>`
        : `<p class="muted">No practice logged this week yet — be the first!</p>`
    }
  </section>`;
}

function formatsHTML(s) {
  const rows = [
    [ICONS.text, "Text updates & discussions"],
    [ICONS.media, "Photo uploads"],
    [ICONS.clock, "Log minutes practiced"],
  ];
  if (s.strava) rows.push([ICONS.pulse, "Sync activities from Strava"]);
  return `<section class="panel">
    <h2 class="panel__title">Share your progress</h2>
    <ul class="formats">${rows.map(([i, t]) => `<li>${i}${t}</li>`).join("")}</ul>
  </section>`;
}

const fmtUptime = (h) => (h >= 1 ? `${Math.floor(h)}h ${Math.round((h % 1) * 60)}m` : `${Math.round(h * 60)}m`);

// The stream player isn't built yet, so cards are links that explain that (data-action="watch").
function streamCard(st, showSkill) {
  const s = skillById(st.skill);
  return `<article class="stream-card">
    <a class="stream-card__media" href="#" data-action="watch" aria-label="${esc(st.user)} streaming ${esc(st.sub)}">
      <div class="thumb"></div>
      <span class="badge-live">Live</span>
      <span class="badge-viewers">${fmtCount(st.viewers)} watching · ${fmtUptime(st.startedH)}</span>
    </a>
    <div class="stream-card__body">
      ${avatar(st.user, st.hue)}
      <div class="stream-card__text">
        <a href="#" data-action="watch"><h3 class="stream-card__title" title="${esc(st.title)}">${esc(st.title)}</h3></a>
        <p class="stream-card__meta">${esc(st.user)}</p>
        <p class="stream-card__meta">${showSkill ? `<a href="${skillHref(s.id)}">${s.name}</a> · ` : ""}${esc(st.sub)}</p>
      </div>
    </div>
  </article>`;
}

function requestsHTML() {
  const rows = [...state.requests].sort((a, b) => b.votes - a.votes);
  return `<section class="panel" id="requestPanel">
    <h2 class="panel__title">Request a community</h2>
    <p class="muted">Don't see your skill? Request it or upvote one. A community opens at ${REQUEST_GOAL} requests.</p>
    <form class="request-form" data-form="request">
      <input class="field" name="name" required maxlength="40" autocomplete="off" placeholder="What do you want to learn?" aria-label="Community name" />
      <button class="btn btn--primary" type="submit">Request</button>
    </form>
    <ul class="requests">${rows
      .map((r) => {
        const pct = Math.min(100, Math.round((r.votes / REQUEST_GOAL) * 100));
        return `<li class="request">
          <button class="request__vote ${r.voted ? "is-voted" : ""}" data-action="vote" data-req="${r.id}"
            aria-pressed="${r.voted}" aria-label="${r.voted ? "Remove your request for" : "Request"} ${esc(r.name)}">${ICONS.up}<span>${r.votes}</span></button>
          <div class="request__main">
            <p class="request__name">${esc(r.name)}${r.votes >= REQUEST_GOAL ? ` <span class="request__ready">Opening soon</span>` : ""}</p>
            <div class="request__bar" role="progressbar" aria-valuenow="${r.votes}" aria-valuemax="${REQUEST_GOAL}" aria-label="${esc(r.name)} requests"><span style="width:${pct}%"></span></div>
          </div>
        </li>`;
      })
      .join("")}</ul>
  </section>`;
}

const matchesQuery = (s) =>
  !query || [s.name, s.blurb, ...s.subs].some((t) => t.toLowerCase().includes(query.toLowerCase()));

function communityGridHTML() {
  const counts = {};
  allPosts().filter(isPublic).forEach((p) => (counts[p.skill] = (counts[p.skill] || 0) + 1));
  const list = SKILLS.filter(matchesQuery);
  if (!list.length) {
    return `<p class="empty">No community for “${esc(query)}” yet. <button class="link-btn" data-action="request-query">Request it</button> and others can upvote it.</p>`;
  }
  return `<div class="skill-grid">${list
    .map((s) =>
      skillCard(s, `${isJoined(s.id) ? "Joined · " : ""}${plural(memberCounts[s.id] || 0, "member")} · ${plural(counts[s.id] || 0, "post")}`, liveIn(s.id).length)
    )
    .join("")}</div>`;
}

// ---------- Views ----------
function renderSidenav() {
  const item = (href, active, icon, hue, name, sub, live) => `
    <li><a class="channel ${active ? "is-active" : ""}" href="${href}" title="${name}" ${active ? 'aria-current="page"' : ""}>
      <span class="channel__avatar skill-icon" ${hue == null ? "" : `style="--hue:${hue}"`}>${icon}</span>
      <div class="channel__info"><p class="channel__name">${name}</p><p class="channel__game">${sub}</p></div>
      ${live ? `<span class="channel__viewers"><span class="live-dot"></span>${live}</span>` : ""}
    </a></li>`;
  $("#skillNav").innerHTML =
    item("#", !view.skill, ICONS.grid, null, "All communities", "Discover & request", LIVE_STREAMS.length) +
    SKILLS.map((s) =>
      item(skillHref(s.id), view.skill?.id === s.id, s.icon, s.hue, s.name,
        isJoined(s.id) ? "Joined" : s.subs.join(", "), liveIn(s.id).length)
    ).join("");
}

function renderHub() {
  document.title = "Communities · Stream Platform";
  const popular = allPosts().filter((p) => isPublic(p) && p.kind === "progress").sort(byPopular).slice(0, 8);
  const discussions = allPosts().filter((p) => isPublic(p) && p.kind === "thread").sort((a, b) => lastActivity(b) - lastActivity(a)).slice(0, 6);
  const live = [...LIVE_STREAMS].sort((a, b) => b.viewers - a.viewers).slice(0, 4);

  main.innerHTML = `
    <section class="learn-hero">
      <p class="learn-hero__eyebrow">Communities</p>
      <h1 class="learn-hero__title">Learn anything, alongside people learning it too.</h1>
      <p class="learn-hero__sub">Every community is a skill people are working on. Watch members stream their practice, see the progress posts everyone's cheering for, and share your own.</p>
    </section>

    <section class="shelf">
      <div class="shelf__head">
        <h2 class="shelf__title">All communities</h2>
        <input class="field community-search" type="search" id="communitySearch" value="${esc(query)}"
          placeholder="Find a community" aria-label="Find a community" />
      </div>
      <div id="communityGrid">${communityGridHTML()}</div>
    </section>

    <section class="shelf">
      <h2 class="shelf__title"><span class="live-dot"></span> Live now: learning on stream</h2>
      ${live.length
        ? `<div class="stream-grid">${live.map((st) => streamCard(st, true)).join("")}</div>`
        : `<p class="empty">Nobody's streaming right now. Check back soon.</p>`}
    </section>

    <div class="learn-cols">
      <section class="shelf">
        <h2 class="shelf__title">Popular progress</h2>
        ${popular.length
          ? `<div class="feed">${popular.map((p) => postCard(p, true)).join("")}</div>`
          : `<p class="empty">No progress posts yet. Open a community and share where you're starting from!</p>`}
      </section>
      <aside class="learn-aside">
        ${yourGroupsPanel()}
        ${requestsHTML()}
        <section class="panel">
          <h2 class="panel__title">Active discussions</h2>
          ${discussions.length ? "" : `<p class="muted">No discussions yet.</p>`}
          <ul class="discussion-list">${discussions
            .map(
              (p) => `<li><a href="${skillHref(p.skill, { tab: "forum", thread: p.id })}">
                <span class="discussion-list__title">${esc(p.title)}</span>
                <span class="muted">${skillById(p.skill).name} · ${replies(p.comments.length)}</span>
              </a></li>`
            )
            .join("")}</ul>
        </section>
      </aside>
    </div>`;
}

function renderSkill() {
  const { skill: s, tab, sub, sort } = view;
  document.title = `${s.name} · Communities`;
  const inSkill = allPosts().filter((p) => p.skill === s.id);
  const posts = inSkill.filter((p) => !sub || p.sub === sub);
  const progress = posts.filter((p) => p.kind === "progress").sort(sort === "new" ? (a, b) => b.t - a.t : byPopular);
  const threads = posts.filter((p) => p.kind === "thread").sort((a, b) => lastActivity(b) - lastActivity(a));
  const live = liveIn(s.id, sub);
  const member = isJoined(s.id);
  // This page's URL with some params changed (pass sub: null to clear the topic).
  const here = ({ tab: t = tab, sub: u = sub, sort: o = sort } = {}) =>
    skillHref(s.id, { tab: t, ...(u ? { sub: u } : {}), ...(o === "new" ? { sort: o } : {}) });
  const subHref = (t) => here({ sub: t });
  const empty = (msg) => `<p class="empty">${msg}</p>`;

  main.innerHTML = `
    <a class="back-link" href="#">← All communities</a>
    <header class="skill-head">
      <div class="skill-head__icon">${s.icon}</div>
      <div class="skill-head__text">
        <h1 class="skill-head__name">${s.name}</h1>
        <p class="skill-head__blurb">${s.blurb}</p>
        <p class="skill-head__stats">${plural(memberCounts[s.id] || 0, "member")} · ${plural(inSkill.filter(isPublic).length, "post")}${
          live.length ? ` · <span class="live-dot"></span>${live.length} live now` : ""}</p>
      </div>
      <button class="btn ${member ? "btn--secondary" : "btn--primary"}" data-action="join" aria-pressed="${member}">${member ? "Joined ✓" : "Join community"}</button>
    </header>

    ${tab === "groups" ? "" : `<nav class="chips" aria-label="Topics">
      <a class="chip ${!sub ? "is-active" : ""}" href="${subHref(null)}">All</a>
      ${s.subs.map((t) => `<a class="chip ${sub === t ? "is-active" : ""}" href="${subHref(t)}">${esc(t)}</a>`).join("")}
    </nav>`}

    <div id="challengeSlot">${challengeHTML(s)}</div>

    <section class="shelf">
      <h2 class="shelf__title">${live.length ? `<span class="live-dot"></span> ` : ""}Live now${sub ? ` in ${esc(sub)}` : ""}</h2>
      ${
        live.length
          ? `<div class="stream-grid">${live.map((st) => streamCard(st, false)).join("")}</div>`
          : empty(`Nobody's streaming ${esc((sub || s.name).toLowerCase())} right now. Check back soon.`)
      }
    </section>

    <nav class="tabs" aria-label="Sections">
      <a class="tab ${tab === "progress" ? "is-active" : ""}" href="${here({ tab: "progress" })}">Progress <span class="tab__count">${progress.length}</span></a>
      <a class="tab ${tab === "forum" ? "is-active" : ""}" href="${here({ tab: "forum" })}">Discussions <span class="tab__count">${threads.length}</span></a>
      <a class="tab ${tab === "groups" ? "is-active" : ""}" href="${here({ tab: "groups", sub: null })}">Groups <span class="tab__count">${Audience.mine.filter((g) => g.skill === s.id && g.status === "active").length}</span></a>
    </nav>

    ${tab === "groups" ? groupsTabHTML(s) : `<div class="learn-cols">
      <div>
        ${
          tab === "forum"
            ? `${threadComposer(s, sub)}
               ${threads.length ? `<ul class="thread-list">${threads.map(threadRow).join("")}</ul>` : empty("No discussions yet. Ask the first question!")}`
            : `${progressComposer(s, sub)}
               <nav class="sort" aria-label="Sort progress posts">
                 <a class="chip ${sort !== "new" ? "is-active" : ""}" href="${here({ sort: "top" })}">Popular</a>
                 <a class="chip ${sort === "new" ? "is-active" : ""}" href="${here({ sort: "new" })}">Recent</a>
               </nav>
               ${progress.length ? `<div class="feed">${progress.map((p) => postCard(p, false)).join("")}</div>` : empty("No progress posts yet. Share where you're starting from!")}`
        }
      </div>
      <aside class="learn-aside">
        ${topLearnersHTML(s)}
        ${formatsHTML(s)}
      </aside>
    </div>`}`;
}

// #post=<id>: one post, e.g. from a copied link. Unlisted posts are only reachable this way.
let permalink = null; // { id, post, error }
function renderPermalink() {
  document.title = "Post · Communities";
  const id = view.postId;
  if (permalink?.id !== id) {
    permalink = { id };
    communityApi(`posts/${id}`)
      .then((raw) => {
        permalink.post = upsert(raw);
        (permalink.post.kind === "thread" ? openThreads : openComments).add(permalink.post.id);
      })
      .catch((e) => { permalink.error = e.message; })
      .finally(() => { if (view.mode === "post" && view.postId === id) render(); });
  }
  const p = permalink.post;
  const s = p && skillById(p.skill);
  main.innerHTML = `
    <a class="back-link" href="${s ? skillHref(s.id) : "#"}">← ${s ? esc(s.name) : "All communities"}</a>
    <div class="permalink">${
      p ? (p.kind === "thread" ? `<ul class="thread-list">${threadRow(p)}</ul>` : postCard(p))
      : `<p class="empty">${permalink.error ? esc(permalink.error) : "Loading…"}</p>`}</div>`;
}

function render() {
  renderSidenav();
  if (view.mode === "group") renderGroup();
  else if (view.mode === "invite") renderInvite();
  else if (view.mode === "post") renderPermalink();
  else if (view.skill) renderSkill();
  else renderHub();
}

function resetDraft() {
  draft.media.forEach((m) => m.session && URL.revokeObjectURL(m.src));
  draft = { media: [], strava: null };
  stravaOpen = false;
}

function route() {
  const q = new URLSearchParams(location.hash.slice(1));
  const prev = view;
  const sort = q.get("sort") === "new" ? "new" : "top";
  if (q.get("group")) {
    const groupId = Number(q.get("group")) || 0;
    const tab = GROUP_TABS.includes(q.get("tab")) ? q.get("tab") : "progress";
    const loaded = groupPage?.id === groupId ? groupPage.data?.group : null;
    view = { mode: "group", groupId, skill: loaded ? skillById(loaded.skill) : null, tab, sub: null, sort };
  } else if (q.get("invite")) {
    view = { mode: "invite", code: q.get("invite"), skill: null };
  } else if (q.get("post")) {
    view = { mode: "post", postId: Number(q.get("post")) || 0, skill: null };
  } else {
    const skill = skillById(q.get("skill")) || null;
    const sub = skill && skill.subs.includes(q.get("sub")) ? q.get("sub") : null;
    const tab = ["progress", "forum", "groups"].includes(q.get("tab")) ? q.get("tab") : skill?.defaultTab || "progress";
    view = { mode: skill ? "skill" : "hub", skill, tab, sub, sort };
  }
  const place = (v) => `${v.mode}:${v.skill?.id}:${v.groupId}`;
  if (place(prev) !== place(view)) resetDraft();
  const threadId = q.get("thread");
  if (threadId) openThreads.add(threadId);
  render();
  loadChallenges();
  const target = threadId && main.querySelector(`[data-id="${CSS.escape(threadId)}"]`);
  target ? target.scrollIntoView({ block: "center" }) : window.scrollTo(0, 0);
}

// ---------- Targeted re-renders (keep in-progress drafts intact) ----------
function refreshPost(p) {
  const el = main.querySelector(`[data-id="${p.id}"]`);
  if (el) el.outerHTML = el.classList.contains("thread") ? threadRow(p) : postCard(p);
}
function refreshAttachments() {
  const el = $("#attachments");
  if (el) el.innerHTML = attachmentsHTML();
}
function refreshStrava() {
  const el = $("#stravaSlot");
  if (el) el.innerHTML = stravaPanelHTML();
  $('[data-action="strava-toggle"]')?.setAttribute("aria-expanded", String(stravaOpen));
}

function refreshRequests() {
  const el = $("#requestPanel");
  if (el) el.outerHTML = requestsHTML();
}

// Request a new community: open the existing one if it already exists, upvote a matching
// request, or start a new request with the member's vote.
function addRequest(raw) {
  const name = raw.trim().replace(/\s+/g, " ").slice(0, 40);
  if (!name) return;
  const key = name.toLowerCase();
  const skill = SKILLS.find((s) => s.name.toLowerCase() === key || s.subs.some((t) => t.toLowerCase() === key));
  if (skill) {
    location.hash = skillHref(skill.id).split("#")[1];
    return toast(`${skill.name} already has a community. Welcome in!`);
  }
  let r = state.requests.find((x) => x.name.toLowerCase() === key);
  if (r && r.voted) return toast(`You've already requested ${r.name}.`);
  if (r) {
    r.voted = true;
    r.votes += 1;
  } else {
    r = { id: uid(), name: name[0].toUpperCase() + name.slice(1), votes: 1, voted: true };
    state.requests.push(r);
  }
  persist();
  refreshRequests();
  $("#requestPanel")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  toast(`Requested ${r.name} — ${REQUEST_GOAL - r.votes > 0 ? `${REQUEST_GOAL - r.votes} more to open it` : "it's ready to open"}.`);
}

// Full-size photo viewer. Grid thumbnails are cropped, so posts open their photos here.
let photoDialog;
function openPhoto(src, alt = "") {
  if (!photoDialog) {
    photoDialog = document.createElement("dialog");
    photoDialog.className = "photo-view";
    photoDialog.innerHTML = `<button type="button" class="photo-view__close" aria-label="Close">×</button><img alt="" />`;
    // Clicking the backdrop or the close button closes it.
    photoDialog.addEventListener("click", (e) => { if (e.target !== photoDialog.querySelector("img")) photoDialog.close(); });
    document.body.append(photoDialog);
  }
  const img = photoDialog.querySelector("img");
  img.src = src;
  img.alt = alt;
  photoDialog.showModal();
}

const toggle = (set, id) => (set.has(id) ? set.delete(id) : set.add(id));

// ---------- Events ----------
main.addEventListener("click", (e) => {
  const el = e.target.closest("[data-action]");
  if (!el) return;
  const id = el.closest("[data-id]")?.dataset.id;
  const p = id && findPost(id);

  switch (el.dataset.action) {
    case "view-photo":
      openPhoto(el.dataset.src, el.querySelector("img")?.alt);
      break;
    case "watch":
      e.preventDefault();
      toast("The stream player is coming soon.");
      break;
    case "vote": {
      const r = state.requests.find((x) => x.id === el.dataset.req);
      r.voted = !r.voted;
      r.votes += r.voted ? 1 : -1;
      persist();
      refreshRequests();
      break;
    }
    case "request-query":
      addRequest(query);
      break;
    case "take-challenge":
      if (view.tab === "progress") { focusComposer(); break; }
      // route() re-renders on this same event, and was registered first.
      window.addEventListener("hashchange", focusComposer, { once: true });
      location.hash = skillHref(view.skill.id, { tab: "progress" }).split("#")[1];
      break;
    case "like":
      if (p.server) {
        communityApi(`posts/${p.serverId}/like`, { method: "POST" })
          .then((r) => { Object.assign(p, r); refreshPost(p); })
          .catch((ex) => toast(ex.message));
        break;
      }
      p.liked = !p.liked;
      p.likes += p.liked ? 1 : -1;
      persist();
      refreshPost(p);
      break;
    case "toggle-comments":
      toggle(openComments, id);
      refreshPost(p);
      if (openComments.has(id)) main.querySelector(`[data-id="${id}"] .comment-form input`)?.focus();
      break;
    case "open-thread":
      toggle(openThreads, id);
      refreshPost(p);
      break;
    case "delete":
      if (p.server) {
        if (!confirm("Delete this post from the community? Your check-in stays in your log.")) return;
        communityApi(`posts/${p.serverId}`, { method: "DELETE" })
          .then(() => {
            forgetPost(p);
            if (permalink?.post === p) Object.assign(permalink, { post: null, error: "You deleted this post." });
            render();
          })
          .catch((ex) => toast(ex.message));
        break;
      }
      if (!confirm("Delete this post?")) return;
      state.posts = state.posts.filter((x) => x.id !== id);
      persist();
      render();
      break;
    case "join": {
      const s = view.skill;
      const join = !isJoined(s.id);
      el.disabled = true;
      communityApi(`members/${encodeURIComponent(s.id)}`, { method: join ? "POST" : "DELETE" })
        .then((m) => {
          setMembers(m);
          render();
          toast(join ? `You joined ${s.name}. Welcome!` : `You left ${s.name}.`);
        })
        .catch((ex) => { el.disabled = false; toast(ex.message); });
      break;
    }
    case "copy-link": {
      const url = `${location.origin}${location.pathname}#post=${p.serverId}`;
      const note = p.visibility === "private"
        ? "Link copied. It only opens for people who can already see this post."
        : "Link copied. Anyone signed in can open it.";
      navigator.clipboard.writeText(url).then(() => toast(note), () => prompt("Copy this link:", url));
      break;
    }
    case "audience":
      openAudienceDialog(p);
      break;
    case "delete-comment": {
      if (!confirm("Delete this comment?")) return;
      const cid = Number(el.dataset.cid);
      communityApi(`posts/${p.serverId}/comments/${cid}`, { method: "DELETE" })
        .then(() => { p.comments = p.comments.filter((c) => c.id !== cid); refreshPost(p); })
        .catch((ex) => toast(ex.message));
      break;
    }
    case "pick-media":
      if (draft.media.length >= MAX_MEDIA) return toast(`You can attach up to ${MAX_MEDIA} photos.`);
      $("#mediaInput").click();
      break;
    case "remove-media": {
      const [m] = draft.media.splice(Number(el.dataset.i), 1);
      if (m?.session) URL.revokeObjectURL(m.src);
      refreshAttachments();
      break;
    }
    case "remove-strava":
      draft.strava = null;
      refreshAttachments();
      break;
    case "strava-toggle":
      stravaOpen = !stravaOpen;
      refreshStrava();
      if (stravaOpen && !strava && !stravaLoading) loadStrava();
      break;
    case "strava-refresh":
      if (!stravaLoading) loadStrava();
      break;
    case "strava-disconnect":
      if (!confirm("Disconnect Strava? Posts you already shared keep their activity.")) return;
      fetch("/api/strava", { method: "DELETE", credentials: "same-origin" })
        .then((r) => r.json())
        .then((data) => { strava = { ...data, activities: [] }; refreshStrava(); toast("Strava disconnected."); })
        .catch(() => toast("Couldn't disconnect Strava. Try again."));
      break;
    case "strava-attach": {
      const { t: _t, ...a } = strava.activities[Number(el.dataset.i)];
      draft.strava = a;
      stravaOpen = false;
      refreshStrava();
      refreshAttachments();
      break;
    }
  }
});

// New posts go to the server with their audience (audience.js).
function submitPost(form, data, body) {
  const kind = form.dataset.form;
  const s = view.skill;
  const title = String(data.get("title") || "").trim();
  if (kind === "thread" && !title) return;
  if (kind === "progress" && !body && !draft.media.length && !draft.strava) return toast("Write something or attach a photo or activity.");
  const minutes = Math.min(1440, Math.max(0, parseInt(data.get("minutes"), 10) || 0)) || null;
  const audience = Audience.read(form);
  const group = pageGroup();
  const btn = form.querySelector("[type=submit]");
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = "Posting…";
  // Photos are stamped again from their clean copies, in case a watermark change hasn't been redrawn yet.
  const images = kind === "progress" ? draft.media.filter((m) => m.type === "image") : [];
  const stamped = Boolean(s.watermark && Watermark.get().on);
  let missedOriginals = 0;
  Promise.all(images.map((m) => (stamped && m.clean ? Watermark.stamp(m.clean) : m.src)))
    .then((photos) => communityApi("posts", {
      method: "POST",
      body: {
        skill: s.id, sub: data.get("sub"), kind, title, body, minutes, ...audience, photos,
        strava: kind === "progress" ? draft.strava : null,
      },
    }))
    .then(async (raw) => {
      // Watermarked photos: keep each clean original too (private to you, for undo/rollback).
      // One request per photo keeps each under the server's size limit. The post is already
      // live, so a failure here only means that photo has no clean copy on file.
      if (stamped) missedOriginals = await saveOriginals(raw.id, images.map((m) => m.clean));
      return raw;
    })
    .then((raw) => {
      const p = upsert(raw);
      shared.unshift(p);
      if (group && p.groups.some((g) => g.id === group.id)) groupPage.posts?.unshift(p);
      if (!group) Audience.remember(`skill.${s.id}`, audience);
      resetDraft();
      if (kind === "thread") openThreads.add(p.id);
      toast(`Posted to ${Audience.where(audience, Audience.postable(s.id), s.name)}.${
        missedOriginals ? ` The unwatermarked copy of ${missedOriginals === 1 ? "1 photo" : `${missedOriginals} photos`} couldn't be saved.` : ""}`);
      // A brand-new post would sit low in Popular, so show Recent where it's on top.
      if (kind === "progress" && view.mode === "skill" && view.sort !== "new") {
        location.hash = skillHref(s.id, { tab: "progress", ...(view.sub ? { sub: view.sub } : {}), sort: "new" }).split("#")[1];
      } else render();
    })
    .catch((ex) => {
      btn.disabled = false;
      btn.textContent = label;
      toast(ex.message);
    });
}

// Uploads the clean originals of a new post's watermarked photos (null = none for that photo),
// trying each twice. Resolves to how many couldn't be saved.
async function saveOriginals(postId, cleans) {
  let missed = 0;
  for (const [n, photo] of cleans.entries()) {
    if (!photo) continue;
    const send = () => communityApi(`posts/${postId}/media/${n}/original`, { method: "POST", body: { photo } });
    try {
      await send().catch(send);
    } catch {
      missed++;
    }
  }
  return missed;
}

// "Who can see this" on your own posts.
let audienceDialog;
function openAudienceDialog(p) {
  const s = skillById(p.skill);
  const groups = Audience.postable(p.skill);
  // Groups you can no longer post to (you left, or only admins post there) would be dropped.
  const stuck = p.groups.filter((g) => !groups.some((x) => x.id === g.id));
  if (!audienceDialog) {
    audienceDialog = document.createElement("dialog");
    audienceDialog.className = "modal";
    audienceDialog.addEventListener("click", (e) => {
      if (e.target === audienceDialog || e.target.closest("[data-close]")) audienceDialog.close();
    });
    document.body.append(audienceDialog);
  }
  audienceDialog.innerHTML = `<form class="modal__body">
    <h2 class="modal__title">Who can see this post?</h2>
    ${Audience.html({ visibility: p.visibility, groups: p.groups.map((g) => g.id) }, groups, s, { legend: "Audience" })}
    ${stuck.length ? `<p class="muted">Saving takes it out of ${esc(stuck.map((g) => g.name).join(", "))}, since you can't post there now.</p>` : ""}
    <div class="modal__actions">
      <button type="button" class="btn btn--secondary" data-close>Cancel</button>
      <button type="submit" class="btn btn--primary">Save</button>
    </div>
  </form>`;
  audienceDialog.querySelector("form").addEventListener("submit", (e) => {
    e.preventDefault();
    const btn = e.target.querySelector("[type=submit]");
    btn.disabled = true;
    const audience = Audience.read(e.target);
    communityApi(`posts/${p.serverId}/audience`, { method: "POST", body: audience })
      .then((raw) => {
        upsert(raw);
        // Taken out of the group whose page is open: drop it from that feed.
        const g = pageGroup();
        if (g && !p.groups.some((x) => x.id === g.id) && groupPage.posts) groupPage.posts = groupPage.posts.filter((x) => x !== p);
        audienceDialog.close();
        render();
        toast(`Saved. It's now shared with ${Audience.where(audience, groups, s.name)}.`);
      })
      .catch((ex) => { btn.disabled = false; toast(ex.message); });
  });
  audienceDialog.showModal();
}

main.addEventListener("submit", (e) => {
  e.preventDefault();
  const form = e.target;
  const data = new FormData(form);
  const body = String(data.get("body") || "").trim();

  switch (form.dataset.form) {
    case "progress":
    case "thread":
      submitPost(form, data, body);
      break;
    case "request":
      addRequest(String(data.get("name") || ""));
      break;
    case "comment": {
      if (!body) return;
      const id = form.closest("[data-id]").dataset.id;
      const p = findPost(id);
      if (p.server) {
        const input = form.querySelector("input");
        input.disabled = true;
        communityApi(`posts/${p.serverId}/comments`, { method: "POST", body: { body } })
          .then((cm) => {
            p.comments.push(cm);
            openComments.add(id);
            refreshPost(p);
            main.querySelector(`[data-id="${id}"] .comment-form input`)?.focus();
          })
          .catch((ex) => { input.disabled = false; toast(ex.message); });
        break;
      }
      p.comments.push({ id: uid(), ...ME, body, t: Date.now() });
      (p.kind === "thread" ? openThreads : openComments).add(id);
      persist();
      refreshPost(p);
      main.querySelector(`[data-id="${id}"] .comment-form input`)?.focus();
      break;
    }
  }
});

// Hub search filters the community grid in place (keeps focus in the search box).
main.addEventListener("input", (e) => {
  if (e.target.id !== "communitySearch") return;
  query = e.target.value.trim();
  $("#communityGrid").innerHTML = communityGridHTML();
});

$("#mediaInput").addEventListener("change", async (e) => {
  const all = [...e.target.files];
  e.target.value = "";
  const files = all.slice(0, MAX_MEDIA - draft.media.length);
  if (files.length < all.length) toast(`Only ${MAX_MEDIA} photos per post.`);
  for (const f of files) {
    if (isImageFile(f)) {
      try {
        // `clean` is kept so the watermark can be redrawn when its settings change.
        const clean = await downscale(f);
        draft.media.push({ type: "image", label: f.name, clean, src: view.skill?.watermark ? await Watermark.stamp(clean) : clean });
      } catch (err) {
        toast(`Couldn't read ${f.name}. ${err.message}`);
      }
    } else if (isVideoFile(f)) {
      // Videos aren't stored on the server yet, so posts can't carry them.
      toast("Videos can't be posted yet. Add photos instead.");
    }
  }
  refreshAttachments();
});

// Watermark settings changed: redraw the attached photos (not the composer, which keeps focus).
// Only the latest settings win if an earlier redraw finishes after a later one.
let stampRun = 0;
Watermark.bind(main, async () => {
  if (!view.skill?.watermark) return;
  const run = ++stampRun;
  const media = draft.media.filter((m) => m.clean);
  try {
    const srcs = await Promise.all(media.map((m) => Watermark.stamp(m.clean)));
    if (run !== stampRun) return;
    media.forEach((m, i) => { m.src = srcs[i]; });
  } catch (ex) {
    toast(ex.message);
  }
  refreshAttachments();
});

$("#collapseBtn").addEventListener("click", () => document.body.classList.toggle("side-collapsed"));
window.addEventListener("hashchange", route);

// Coming back from Strava's consent screen (api/strava.js adds strava=connected|error).
// Strip those params first, then route() (which resets the draft, closing the Strava panel),
// then reopen the panel.
{
  const q = new URLSearchParams(location.hash.slice(1));
  const result = q.get("strava");
  const reason = q.get("reason");
  if (result) {
    q.delete("strava");
    q.delete("reason");
    history.replaceState(null, "", `#${q}`);
  }
  route();
  loadShared();
  if (result === "connected") {
    stravaOpen = true;
    loadStrava();
    toast("Strava connected. Pick an activity to share.");
  } else if (result) {
    toast(reason || "Strava wasn't connected.");
  }
}
