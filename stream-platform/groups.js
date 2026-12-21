// Groups inside a community: smaller circles to share with instead of everyone. The server
// side is api/communities.js + lib/groups.js, which enforce every rule below again.
//
//   #skill=<id>&tab=groups     your groups in that community, listed groups to join, "Start a group"
//   #group=<id>&tab=<t>        a group: progress | forum | members | invites (admins) | settings (admins)
//   #invite=<code>             an invite link's landing page
//
// Loaded before communities.js (whose route() needs GROUP_TABS), and calls its helpers
// ($, esc, view, render, toast, communityApi, upsert, postCard, …) only once the page runs.

const GROUP_TABS = ["progress", "forum", "members", "invites", "settings"];
const ACCESS_INFO = {
  open: { label: "Open", hint: "Listed in the community. Anyone can join." },
  approval: { label: "Ask to join", hint: "Listed in the community. An admin approves each person." },
  invite: { label: "Invite only", hint: "Hidden. People can only join with an invite link." },
};
const POSTING_INFO = {
  members: { label: "Every member", hint: "Anyone in the group can post to it." },
  admins: { label: "Admins only", hint: "Members read and comment; admins post." },
};
const ROLE_LABEL = { owner: "Owner", admin: "Admin", member: "Member" };
const YOUR_ROLE = { owner: "You own it", admin: "You're an admin", member: "You're a member" };

let groupPage = null;          // { id, data: GET groups/:id, posts: [...] | undefined, error }
const discoverBySkill = {};    // skill id → listed groups you could join (null while loading)
let invitePage = null;         // { code, data, error }

const groupMain = document.getElementById("learnMain");
const groupHue = (id) => (id * 47) % 360;
const groupAvatar = (g, cls = "") =>
  `<span class="group-avatar ${cls}" style="--hue:${groupHue(g.id)}" aria-hidden="true">${esc(g.name[0] || "?")}</span>`;
const groupHref = (id, tab) => `#${new URLSearchParams({ group: id, ...(tab && tab !== "progress" ? { tab } : {}) })}`;
const inviteUrl = (code) => `${location.origin}${location.pathname}#invite=${code}`;

function until(t) {
  const h = (t - Date.now()) / HOUR;
  if (h <= 0) return "Expired";
  return h < 24 ? `Expires in ${Math.max(1, Math.round(h))}h` : `Expires in ${Math.round(h / 24)}d`;
}

const choices = (info, name, value) => Object.entries(info).map(([id, c]) => `
  <label class="choice"><input type="radio" name="${name}" value="${id}" ${id === value ? "checked" : ""} />
    <span><strong>${c.label}</strong><span class="muted">${c.hint}</span></span></label>`).join("");

// Reload your groups (the audience pickers and counts use them), then re-render.
const refreshMine = () => Audience.load().catch(() => {}).then(render);

/* ---------- Community "Groups" tab ---------- */

function groupRow(g, { showSkill = false } = {}) {
  const state = g.role ? ROLE_LABEL[g.role] : g.status === "pending" ? "Request sent" : "";
  const join = g.status ? ""
    : g.access === "open" ? `<button class="btn btn--primary" data-action="group-join" data-group="${g.id}">Join</button>`
    : `<a class="btn btn--secondary" href="${groupHref(g.id)}">Ask to join</a>`;
  return `<li class="group-row">
    <a class="group-row__link" href="${groupHref(g.id)}">
      ${groupAvatar(g)}
      <span class="group-row__text">
        <strong>${esc(g.name)}</strong>
        <span class="muted">${showSkill ? `${skillById(g.skill)?.name} · ` : ""}${ACCESS_INFO[g.access].label} · ${plural(g.members, "member")}${state ? ` · ${state}` : ""}</span>
        ${g.description ? `<span class="group-row__desc">${esc(g.description)}</span>` : ""}
      </span>
    </a>
    ${g.pending ? `<a class="count-badge" href="${groupHref(g.id, "members")}">${plural(g.pending, "request")}</a>` : ""}
    ${join}
  </li>`;
}

async function loadDiscover(skillId) {
  try {
    discoverBySkill[skillId] = (await communityApi(`groups?skill=${encodeURIComponent(skillId)}`)).discover;
  } catch (e) {
    discoverBySkill[skillId] = [];
    toast(`Couldn't load groups. ${e.message}`);
  }
  const slot = document.getElementById("discoverSlot");
  if (slot && view.skill?.id === skillId) slot.innerHTML = discoverHTML(skillById(skillId));
}

function discoverHTML(s) {
  const list = discoverBySkill[s.id];
  if (list == null) return `<p class="empty">Loading groups…</p>`;
  return list.length
    ? `<ul class="group-list">${list.map((g) => groupRow(g)).join("")}</ul>`
    : `<p class="empty">No listed ${esc(s.name)} groups yet. Start the first one!</p>`;
}

function groupsTabHTML(s) {
  if (!(s.id in discoverBySkill)) {
    discoverBySkill[s.id] = null;
    loadDiscover(s.id);
  }
  const mine = Audience.mine.filter((g) => g.skill === s.id);
  return `<div class="learn-cols">
    <div>
      <section class="shelf">
        <h2 class="shelf__title">Your groups</h2>
        ${mine.length ? `<ul class="group-list">${mine.map((g) => groupRow(g)).join("")}</ul>`
          : `<p class="empty">You're not in any ${esc(s.name)} groups yet. Join one below, or start your own.</p>`}
      </section>
      <section class="shelf">
        <h2 class="shelf__title">Find a group</h2>
        <div id="discoverSlot">${discoverHTML(s)}</div>
        <p class="muted group-note">Invite-only groups aren't listed. Ask a member for a link.</p>
      </section>
    </div>
    <aside class="learn-aside">
      <form class="panel group-form" data-form="group-create">
        <h2 class="panel__title">Start a group</h2>
        <p class="muted">A smaller circle inside ${esc(s.name)}: a class, a few friends, an accountability buddy. You'll run it.</p>
        <input class="field" name="name" required minlength="3" maxlength="60" placeholder="Group name" aria-label="Group name" autocomplete="off" />
        <textarea class="field" name="description" rows="2" maxlength="500" placeholder="What's it for? (optional)" aria-label="Description"></textarea>
        <fieldset class="choice-list"><legend>Who can join</legend>${choices(ACCESS_INFO, "access", "approval")}</fieldset>
        <button class="btn btn--primary" type="submit">Create group</button>
      </form>
      <section class="panel">
        <h2 class="panel__title">How groups work</h2>
        <ul class="formats group-how">
          <li>${Audience.ICONS.group}Share posts and check-ins with just your group: pick it under “Who can see this”.</li>
          <li>${Audience.ICONS.private}Only members see what's posted in a group. Make a post public too and the whole community sees it.</li>
          <li>${ICONS.pin}Admins approve members, make invite links, and pin or remove posts.</li>
        </ul>
      </section>
    </aside>
  </div>`;
}

// Hub sidebar: your groups across every community.
function yourGroupsPanel() {
  const mine = Audience.mine;
  return `<section class="panel">
    <h2 class="panel__title">Your groups</h2>
    ${mine.length
      ? `<ul class="discussion-list">${mine.map((g) => `<li><a href="${groupHref(g.id, g.pending ? "members" : "")}">
          <span class="discussion-list__title">${esc(g.name)}</span>
          <span class="muted">${skillById(g.skill)?.name || "Archived community"} · ${g.status === "pending" ? "Request sent" : plural(g.members, "member")}${
            g.pending ? ` · <strong>${plural(g.pending, "request")} waiting</strong>` : ""}</span></a></li>`).join("")}</ul>`
      : `<p class="muted">Groups are smaller circles inside a community, for sharing with a few people instead of everyone. Open a community's Groups tab to join or start one.</p>`}
  </section>`;
}

/* ---------- Group page ---------- */

async function loadGroup(id) {
  try {
    const data = await communityApi(`groups/${id}`);
    groupPage = { id, data, posts: groupPage?.id === id ? groupPage.posts : undefined };
    if (data.group.status === "active") {
      groupPage.posts = (await communityApi(`groups/${id}/posts`)).posts.map(upsert);
    }
  } catch (e) {
    groupPage = { id, error: e.message };
  }
  if (view.mode === "group" && view.groupId === id) render();
}

function groupButtonsHTML(g) {
  if (g.status === "pending") return `<button class="btn btn--secondary" data-action="group-leave">Cancel request</button>`;
  if (!g.status) return g.access === "open" ? `<button class="btn btn--primary" data-action="group-join">Join group</button>` : "";
  const invite = g.isAdmin ? `<a class="btn btn--primary" href="${groupHref(g.id, "invites")}">Invite people</a>` : "";
  const leave = g.role === "owner" ? "" : `<button class="btn btn--secondary" data-action="group-leave">Leave</button>`;
  return `<div class="group-head__actions">${invite}${leave}</div>`;
}

function aboutHTML(g, members) {
  const admins = (members || []).filter((m) => m.role !== "member");
  return `
    <section class="panel">
      <h2 class="panel__title">About</h2>
      <ul class="formats">
        <li>${g.access === "invite" ? Audience.ICONS.private : Audience.ICONS.group}${ACCESS_INFO[g.access].hint}</li>
        <li>${ICONS.text}${POSTING_INFO[g.posting].hint}</li>
        <li>${ICONS.clock}Started ${new Date(g.t).toLocaleDateString(undefined, { month: "long", year: "numeric" })}</li>
      </ul>
    </section>
    ${g.rules ? `<section class="panel"><h2 class="panel__title">Rules</h2><p class="group-rules">${esc(g.rules)}</p></section>` : ""}
    ${admins.length ? `<section class="panel"><h2 class="panel__title">Run by</h2><ol class="leaders">${admins.map((m) =>
      `<li>${avatar(m.name, m.hue, "channel__avatar--sm")}<span class="leaders__name">${esc(m.name)}</span><span class="muted">${ROLE_LABEL[m.role]}</span></li>`).join("")}</ol></section>` : ""}
    <section class="panel">
      <h2 class="panel__title">Privacy</h2>
      <p class="muted">What you post here is seen by the group's members. It only reaches the rest of the community if you make the post public.</p>
    </section>`;
}

function outsiderHTML(g) {
  if (g.status === "pending") {
    return `<p class="empty">Your request to join is waiting for an admin. You'll see the group's posts once you're in.</p>`;
  }
  if (g.access === "open") {
    return `<div class="empty">Only members see what's posted here.<br /><br /><button class="btn btn--primary" data-action="group-join">Join ${esc(g.name)}</button></div>`;
  }
  return `<form class="panel group-form" data-form="group-join">
    <h2 class="panel__title">Ask to join</h2>
    <p class="muted">Only members see what's posted here. An admin will look at your request.</p>
    <textarea class="field" name="message" rows="2" maxlength="300" placeholder="Say hi to the admins (optional)" aria-label="Message to the admins"></textarea>
    <button class="btn btn--primary" type="submit">Ask to join</button>
  </form>`;
}

const sortGroupPosts = (posts) => posts.sort((a, b) => (b.pinned - a.pinned) || (b.t - a.t));

function groupFeedHTML(g, s, tab) {
  const posts = groupPage.posts;
  if (!posts) return `<p class="empty">Loading posts…</p>`;
  const cantPost = s ? `<p class="muted group-note">Only the group's admins post here. You can like and comment.</p>`
    : `<p class="muted group-note">This community is archived. You can still read the group's posts.</p>`;
  if (tab === "forum") {
    const threads = posts.filter((p) => p.kind === "thread");
    return `${g.canPost && s ? threadComposer(s, null) : cantPost}
      ${threads.length ? `<ul class="thread-list">${threads.map(threadRow).join("")}</ul>` : `<p class="empty">No discussions yet.${s ? " Ask the group something!" : ""}</p>`}`;
  }
  const progress = posts.filter((p) => p.kind === "progress");
  return `${g.canPost && s ? `<button type="button" class="btn btn--primary" data-action="compose-post">Create post</button>` : cantPost}
    ${progress.length ? `<div class="feed">${progress.map((p) => postCard(p, false)).join("")}</div>`
      : `<p class="empty">Nothing shared yet.${s ? ` Post an update, or share a check-in from Today with ${esc(g.name)}.` : ""}</p>`}`;
}

function memberActions(g, m) {
  if (m.mine) return [];
  const acts = [];
  if (g.role === "owner") {
    acts.push(m.role === "admin" ? ["demote", "Remove admin"] : ["promote", "Make admin"], ["transfer", "Make owner"]);
  }
  if (g.role === "owner" || (g.role === "admin" && m.role === "member")) acts.push(["remove", "Remove"], ["ban", "Ban"]);
  return acts;
}

function memberRow(m, acts, { note = "", when = "Joined" } = {}) {
  return `<li class="member">
    ${avatar(m.name, m.hue)}
    <div class="member__main">
      <p><strong>${esc(m.name)}</strong>${m.mine ? " (you)" : ""}${m.role && m.role !== "member" ? ` <span class="role-badge">${ROLE_LABEL[m.role]}</span>` : ""}</p>
      <p class="muted">${when} ${timeAgo(m.t)}</p>
      ${note ? `<p class="member__note">“${esc(note)}”</p>` : ""}
    </div>
    <div class="member__actions">${acts.map(([act, label, primary]) =>
      `<button class="${primary ? "btn btn--primary" : "link-btn"}" data-action="member" data-member="${m.id}" data-act="${act}">${label}</button>`).join("")}</div>
  </li>`;
}

function membersHTML({ group: g, members = [], requests = [], banned = [] }) {
  return `
    ${requests.length ? `<section class="shelf"><h2 class="shelf__title">Asking to join · ${requests.length}</h2>
      <ul class="member-list">${requests.map((m) => memberRow(m, [["approve", "Approve", true], ["decline", "Decline"], ["ban", "Ban"]], { note: m.message, when: "Asked" })).join("")}</ul></section>` : ""}
    <section class="shelf"><h2 class="shelf__title">Members · ${members.length}</h2>
      <ul class="member-list">${members.map((m) => memberRow(m, memberActions(g, m))).join("")}</ul></section>
    ${banned.length ? `<section class="shelf"><h2 class="shelf__title">Banned</h2>
      <p class="muted">They can't see the group, ask to join or use invite links.</p>
      <ul class="member-list">${banned.map((m) => memberRow(m, [["unban", "Unban"]], { when: "Since" })).join("")}</ul></section>` : ""}`;
}

function invitesHTML({ group: g, invites = [] }) {
  const row = (i) => {
    const on = i.state === "active";
    const uses = i.maxUses ? `${i.uses} of ${i.maxUses} uses` : plural(i.uses, "use");
    const expiry = !on ? i.state[0].toUpperCase() + i.state.slice(1) : i.expires ? until(i.expires) : "Never expires";
    return `<li class="invite ${on ? "" : "is-off"}">
      <p class="invite__head"><strong>${esc(i.label || "Invite link")}</strong><span class="muted">${uses} · ${expiry} · made by ${esc(i.by)} ${timeAgo(i.t)}</span></p>
      ${on ? `<div class="invite__link">
        <input class="field" readonly value="${esc(inviteUrl(i.code))}" aria-label="Invite link" />
        <button class="btn btn--secondary" data-action="invite-copy" data-url="${esc(inviteUrl(i.code))}">Copy</button>
        <button class="link-btn" data-action="invite-revoke" data-invite="${i.id}">Turn off</button>
      </div>` : ""}
    </li>`;
  };
  return `<form class="panel group-form" data-form="group-invite">
      <h2 class="panel__title">New invite link</h2>
      <p class="muted">Anyone signed in who opens the link can join${g.access === "approval" ? " without waiting for approval" : ""}. Turn a link off whenever you like.</p>
      <div class="form-row">
        <label class="form-field"><span>Label</span><input class="field" name="label" maxlength="60" placeholder="e.g. Tuesday class" /></label>
        <label class="form-field"><span>Expires</span><select class="field" name="expiresDays">
          <option value="">Never</option><option value="1">After 1 day</option><option value="7" selected>After 7 days</option><option value="30">After 30 days</option></select></label>
        <label class="form-field"><span>Uses</span><select class="field" name="maxUses">
          <option value="">No limit</option>${[1, 5, 10, 25, 100].map((n) => `<option value="${n}">${n}</option>`).join("")}</select></label>
        <button class="btn btn--primary" type="submit">Create link</button>
      </div>
    </form>
    ${invites.length ? `<ul class="invite-list">${invites.map(row).join("")}</ul>` : `<p class="empty">No invite links yet.</p>`}`;
}

function settingsHTML(g) {
  return `<form class="panel group-form" data-form="group-settings">
      <h2 class="panel__title">Group settings</h2>
      <label class="form-field"><span>Name</span><input class="field" name="name" required minlength="3" maxlength="60" value="${esc(g.name)}" /></label>
      <label class="form-field"><span>Description</span><textarea class="field" name="description" rows="2" maxlength="500">${esc(g.description)}</textarea></label>
      <label class="form-field"><span>Announcement</span><small class="muted">Shown to members above the feed: this week's prompt, a meetup time, a welcome.</small>
        <textarea class="field" name="announcement" rows="2" maxlength="500">${esc(g.announcement)}</textarea></label>
      <label class="form-field"><span>Rules</span><small class="muted">What's welcome here, and what isn't. Shown to people before they join.</small>
        <textarea class="field" name="rules" rows="4" maxlength="2000">${esc(g.rules)}</textarea></label>
      <fieldset class="choice-list"><legend>Who can join</legend>${choices(ACCESS_INFO, "access", g.access)}</fieldset>
      <fieldset class="choice-list"><legend>Who can post</legend>${choices(POSTING_INFO, "posting", g.posting)}</fieldset>
      <div><button class="btn btn--primary" type="submit">Save changes</button></div>
    </form>
    ${g.role === "owner"
      ? `<section class="panel danger-zone">
          <h2 class="panel__title">Delete group</h2>
          <p class="muted">Deletes the group, its member list and its invite links for good. Posts stay with the people who wrote them.</p>
          <button class="btn btn--danger" data-action="group-delete">Delete ${esc(g.name)}</button>
        </section>`
      : `<p class="muted group-note">Only the owner can delete the group or change its admins.</p>`}`;
}

function renderGroup() {
  const id = view.groupId;
  if (groupPage?.id !== id) {
    groupPage = { id };
    loadGroup(id);
  }
  if (!groupPage.data) {
    document.title = "Group · Communities";
    main.innerHTML = `<a class="back-link" href="#browse">← All communities</a>
      <p class="empty">${groupPage.error ? esc(groupPage.error) : "Loading the group…"}</p>`;
    return;
  }
  const data = groupPage.data;
  const g = data.group;
  const s = skillById(g.skill);
  view.skill = s;
  renderSidenav();
  document.title = `${g.name} · ${s?.name || "Communities"}`;
  const member = g.status === "active";
  const adminTab = ["invites", "settings"].includes(view.tab);
  const tab = member && (!adminTab || g.isAdmin) ? view.tab : "progress";
  const posts = groupPage.posts || [];
  const count = (kind) => posts.filter((p) => p.kind === kind).length;
  const tabLink = (t, label, n) =>
    `<a class="tab ${tab === t ? "is-active" : ""}" href="${groupHref(g.id, t)}">${label}${n == null ? "" : ` <span class="tab__count">${n}</span>`}</a>`;

  main.innerHTML = `
    <a class="back-link" href="${s ? skillHref(s.id, { tab: "groups" }) : "#browse"}">← ${s ? `${esc(s.name)} groups` : "All communities"}</a>
    <header class="skill-head group-head">
      ${groupAvatar(g, "group-avatar--lg")}
      <div class="skill-head__text">
        <h1 class="skill-head__name">${esc(g.name)}</h1>
        <p class="skill-head__stats">${ACCESS_INFO[g.access].label} · ${plural(g.members, "member")}${s ? ` · in <a href="${skillHref(s.id)}">${esc(s.name)}</a>` : ""}${g.role ? ` · ${YOUR_ROLE[g.role]}` : ""}</p>
        ${g.description ? `<p class="skill-head__blurb">${esc(g.description)}</p>` : ""}
      </div>
      ${groupButtonsHTML(g)}
    </header>
    ${member ? `
      ${g.announcement ? `<div class="announcement"><span class="announcement__label">Announcement</span><p>${esc(g.announcement)}</p></div>` : ""}
      <nav class="tabs" aria-label="Group sections">
        ${tabLink("progress", "Progress", count("progress"))}
        ${tabLink("forum", "Discussions", count("thread"))}
        ${tabLink("members", "Members", g.members)}
        ${g.isAdmin ? tabLink("invites", "Invite links") + tabLink("settings", "Settings") : ""}
        ${g.isAdmin && g.pending ? `<a class="count-badge tabs__badge" href="${groupHref(g.id, "members")}">${plural(g.pending, "request")}</a>` : ""}
      </nav>
      <div class="learn-cols">
        <div>${
          tab === "members" ? membersHTML(data)
          : tab === "invites" ? invitesHTML(data)
          : tab === "settings" ? settingsHTML(g)
          : groupFeedHTML(g, s, tab)}</div>
        <aside class="learn-aside">${aboutHTML(g, data.members)}</aside>
      </div>`
    : `<div class="learn-cols">
        <div>${outsiderHTML(g)}</div>
        <aside class="learn-aside">${aboutHTML(g)}</aside>
      </div>`}`;
}

/* ---------- Invite links ---------- */

function renderInvite() {
  document.title = "Group invite · Communities";
  const code = view.code;
  if (invitePage?.code !== code) {
    invitePage = { code };
    communityApi(`invites/${encodeURIComponent(code)}`)
      .then((d) => { invitePage.data = d; })
      .catch((e) => { invitePage.error = e.message; })
      .finally(() => { if (view.mode === "invite" && view.code === code) render(); });
  }
  const d = invitePage.data;
  if (!d) {
    main.innerHTML = `<a class="back-link" href="#browse">← All communities</a>
      <p class="empty">${invitePage.error ? esc(invitePage.error) : "Opening your invite…"}</p>`;
    return;
  }
  const g = d.group;
  const s = skillById(g.skill);
  main.innerHTML = `
    <section class="invite-card">
      ${groupAvatar(g, "group-avatar--lg")}
      <p class="learn-hero__eyebrow">You're invited to a ${esc(s?.name || "")} group</p>
      <h1 class="invite-card__name">${esc(g.name)}</h1>
      <p class="muted">${ACCESS_INFO[g.access].label} · ${plural(g.members, "member")}</p>
      ${g.description ? `<p class="invite-card__desc">${esc(g.description)}</p>` : ""}
      ${g.rules ? `<details class="invite-card__rules"><summary>Group rules</summary><p class="group-rules">${esc(g.rules)}</p></details>` : ""}
      ${d.member ? `<a class="btn btn--primary" href="${groupHref(g.id)}">Open the group</a>`
        : `<button class="btn btn--primary" data-action="invite-accept">Join ${esc(g.name)}</button>`}
      <p class="muted invite-card__note">Members see your name and whatever you share with the group.</p>
    </section>`;
}

/* ---------- Events ---------- */

// After joining or asking to join: refresh the page you're on.
function afterJoin(data) {
  const g = data.group;
  toast(g.status === "active" ? `You joined ${g.name}. Welcome!` : "Request sent. An admin will review it.");
  if (groupPage?.id === g.id) {
    groupPage.data = data;
    if (g.status === "active") return Audience.load().catch(() => {}).then(() => loadGroup(g.id));
  }
  delete discoverBySkill[g.skill];
  return refreshMine();
}

const CONFIRM = {
  remove: (n) => `Remove ${n} from the group? They can join again if the group lets them.`,
  ban: (n) => `Ban ${n}? They won't be able to see the group, ask to join or use invite links.`,
  decline: (n) => `Decline ${n}'s request?`,
  transfer: (n) => `Make ${n} the owner? You'll become an admin, and only they can undo this.`,
};

groupMain.addEventListener("click", async (e) => {
  const el = e.target.closest("[data-action]");
  if (!el) return;
  const g = groupPage?.data?.group;
  const run = async (fn) => {
    el.disabled = true;
    try { await fn(); } catch (ex) { toast(ex.message); } finally { el.disabled = false; }
  };

  switch (el.dataset.action) {
    case "group-join": {
      const id = Number(el.dataset.group) || g.id;
      return run(async () => afterJoin(await communityApi(`groups/${id}/join`, { method: "POST", body: {} })));
    }
    case "group-leave": {
      const pending = g.status === "pending";
      if (!pending && !confirm(`Leave ${g.name}?${g.access === "invite" ? " You'll need a new invite link to come back." : ""}`)) return;
      return run(async () => {
        await communityApi(`groups/${g.id}/leave`, { method: "POST", body: {} });
        toast(pending ? "Request cancelled." : `You left ${g.name}.`);
        groupPage = null;
        delete discoverBySkill[g.skill];
        await Audience.load().catch(() => {});
        if (g.access === "invite" && !pending) location.hash = skillHref(g.skill, { tab: "groups" }).split("#")[1];
        else render();
      });
    }
    case "member": {
      const act = el.dataset.act;
      const name = el.closest(".member")?.querySelector("strong")?.textContent || "this person";
      if (CONFIRM[act] && !confirm(CONFIRM[act](name))) return;
      return run(async () => {
        groupPage.data = await communityApi(`groups/${g.id}/members/${el.dataset.member}`, { method: "POST", body: { action: act } });
        if (act === "approve") toast(`${name} is in.`);
        if (act === "transfer") toast(`${name} owns the group now.`);
        await refreshMine();
      });
    }
    case "invite-copy":
      navigator.clipboard.writeText(el.dataset.url).then(
        () => toast("Invite link copied. Send it to the people you want in the group."),
        () => el.previousElementSibling?.select());
      return;
    case "invite-revoke":
      if (!confirm("Turn this link off? People who already joined stay in the group.")) return;
      return run(async () => {
        groupPage.data = await communityApi(`groups/${g.id}/invites/${el.dataset.invite}`, { method: "DELETE" });
        render();
      });
    case "group-pin":
    case "group-remove-post": {
      const p = findPost(el.closest("[data-id]")?.dataset.id);
      if (!p) return;
      const remove = el.dataset.action === "group-remove-post";
      if (remove && !confirm(`Take this post out of ${g.name}? It isn't deleted: ${p.mine ? "you" : p.user} still ${p.mine ? "have" : "has"} it.`)) return;
      return run(async () => {
        const r = await communityApi(`groups/${g.id}/posts/${p.serverId}/${remove ? "remove" : "pin"}`, { method: "POST", body: {} });
        if (remove) {
          groupPage.posts = groupPage.posts.filter((x) => x !== p);
          p.groups = p.groups.filter((x) => x.id !== g.id);
        } else {
          p.pinned = r.pinned;
          sortGroupPosts(groupPage.posts);
        }
        render();
      });
    }
    case "group-delete":
      if (!confirm(`Delete ${g.name} for good? Its members, invite links and pins go too. Posts stay with their authors.`)) return;
      return run(async () => {
        await communityApi(`groups/${g.id}`, { method: "DELETE" });
        groupPage = null;
        delete discoverBySkill[g.skill];
        await Audience.load().catch(() => {});
        toast(`${g.name} was deleted.`);
        location.hash = skillHref(g.skill, { tab: "groups" }).split("#")[1];
      });
    case "invite-accept":
      return run(async () => {
        const { groupId } = await communityApi(`invites/${encodeURIComponent(view.code)}`, { method: "POST", body: {} });
        await Audience.load().catch(() => {});
        if (groupPage?.id === groupId) groupPage = null;
        toast(`Welcome to ${invitePage.data.group.name}!`);
        location.hash = groupHref(groupId).slice(1);
      });
  }
});

groupMain.addEventListener("submit", async (e) => {
  const form = e.target;
  const kind = form.dataset.form;
  if (!["group-create", "group-settings", "group-invite", "group-join"].includes(kind)) return;
  e.preventDefault();
  const data = Object.fromEntries(new FormData(form));
  const btn = form.querySelector("[type=submit]");
  const g = groupPage?.data?.group;
  btn.disabled = true;
  try {
    if (kind === "group-create") {
      const created = await communityApi("groups", { method: "POST", body: { ...data, skill: view.skill.id } });
      groupPage = { id: created.group.id, data: created, posts: [] };
      await Audience.load().catch(() => {});
      toast(`${created.group.name} is ready. Invite people with a link.`);
      location.hash = groupHref(created.group.id, "invites").slice(1);
    } else if (kind === "group-settings") {
      groupPage.data = await communityApi(`groups/${g.id}`, { method: "POST", body: data });
      toast("Saved.");
      await refreshMine();
    } else if (kind === "group-invite") {
      groupPage.data = await communityApi(`groups/${g.id}/invites`, { method: "POST", body: data });
      toast("Link created. Copy it below.");
      render();
    } else if (kind === "group-join") {
      await afterJoin(await communityApi(`groups/${g.id}/join`, { method: "POST", body: data }));
    }
  } catch (ex) {
    toast(ex.message);
    btn.disabled = false;
  }
});
