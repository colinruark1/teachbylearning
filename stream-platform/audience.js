// Audience picker: who can see a post, and which of your groups it also goes to.
//   Public    in the community's feeds for every member
//   Unlisted  kept out of feeds; anyone signed in with the link can see it
//   Private   only you
// Members of every group you pick can see it too, whichever of the three you choose.
//
// Used by the Communities composers and the "Who can see this" dialog on your own posts
// (communities.js), and by the check-in form on Today (today.js). The server checks all of
// it again (api/communities.js). Loaded by communities.html and today.html. It declares only
// `Audience`, so pages keep their own `$`/`esc`.
const Audience = (() => {
  const e = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const svg = (d) => `<svg class="ico" viewBox="0 0 20 20" width="16" height="16" aria-hidden="true">${d}</svg>`;
  const ICONS = {
    public: svg('<circle cx="10" cy="10" r="7.5"/><path d="M2.5 10h15M10 2.5c2.2 2 3.2 4.6 3.2 7.5s-1 5.5-3.2 7.5c-2.2-2-3.2-4.6-3.2-7.5s1-5.5 3.2-7.5z"/>'),
    unlisted: svg('<path d="M8.5 11.5a3.5 3.5 0 0 0 5 0l2.5-2.5a3.5 3.5 0 0 0-5-5l-1 1"/><path d="M11.5 8.5a3.5 3.5 0 0 0-5 0L4 11a3.5 3.5 0 0 0 5 5l1-1"/>'),
    private: svg('<rect x="4" y="9" width="12" height="8.5" rx="1.5"/><path d="M6.8 9V6.5a3.2 3.2 0 0 1 6.4 0V9"/>'),
    group: svg('<circle cx="7.5" cy="7" r="2.8"/><path d="M2.5 16.5a5 5 0 0 1 10 0"/><circle cx="14" cy="8" r="2.2"/><path d="M13 12a4 4 0 0 1 4.5 4.5"/>'),
  };
  const LABELS = { public: "Public", unlisted: "Unlisted", private: "Private" };
  const list = (names) => new Intl.ListFormat(undefined, { type: "conjunction" }).format(names);

  function hint(visibility, groupNames, community) {
    const g = groupNames.length ? list(groupNames) : "";
    if (visibility === "unlisted") {
      return g ? `Kept out of the ${community} feed, and shown in ${g}. Anyone signed in with the link can see it too.`
        : "Kept out of feeds. Anyone signed in with the link can see it.";
    }
    if (visibility === "private") return g ? `Only you and the members of ${g} can see it.` : "Only you can see it.";
    return g ? `Everyone in ${community} can see it, and it also shows in ${g}.` : `Everyone in ${community} can see it in the feed.`;
  }

  let seq = 0;
  // value: { visibility, groups: [ids] }. groups: the [{ id, name }] the user can post to.
  // skill: the community's SKILLS entry, if it's still active.
  function html(value, groups, skill, { legend = "Who can see this" } = {}) {
    const name = `aud${++seq}`;
    const v = LABELS[value?.visibility] ? value.visibility : "public";
    const picked = new Set((value?.groups || []).map(Number));
    const names = groups.filter((g) => picked.has(g.id)).map((g) => g.name);
    const community = skill?.name || "the community";
    return `<fieldset class="audience" data-audience data-community="${e(community)}">
      <legend class="audience__legend">${legend}</legend>
      <div class="audience__levels">${Object.entries(LABELS).map(([id, label]) => `
        <label class="audience__level"><input type="radio" name="${name}" value="${id}" ${id === v ? "checked" : ""} />${ICONS[id]}<span>${label}</span></label>`).join("")}
      </div>
      ${groups.length
        ? `<div class="audience__groups"><span class="audience__sub">${ICONS.group}Also share with</span>${groups.map((g) => `
            <label class="audience__group"><input type="checkbox" value="${g.id}" data-name="${e(g.name)}" ${picked.has(g.id) ? "checked" : ""} /><span>${e(g.name)}</span></label>`).join("")}</div>`
        : skill ? `<p class="audience__none">Want a smaller circle? <a href="${skillHref(skill.id, { tab: "groups" })}">Start or join a ${e(skill.name)} group</a>.</p>` : ""}
      <p class="audience__hint" data-audience-hint>${e(hint(v, names, community))}</p>
    </fieldset>`;
  }

  // The picker's value: { visibility, groups: [ids] }.
  function read(root) {
    const f = root.matches?.("[data-audience]") ? root : root.querySelector("[data-audience]");
    if (!f) return { visibility: "public", groups: [] };
    return {
      visibility: f.querySelector("input[type=radio]:checked")?.value || "public",
      groups: [...f.querySelectorAll("input[type=checkbox]:checked")].map((i) => Number(i.value)),
    };
  }

  // Keep the explanation under the picker in step with the choice.
  document.addEventListener("change", (ev) => {
    const f = ev.target.closest?.("[data-audience]");
    if (!f) return;
    const { visibility } = read(f);
    const names = [...f.querySelectorAll("input[type=checkbox]:checked")].map((i) => i.dataset.name);
    f.querySelector("[data-audience-hint]").textContent = hint(visibility, names, f.dataset.community);
  });

  // Where a post went, for toasts: "Writing", "Poets and Book club", "an unlisted post", ….
  function where(value, groups, communityName) {
    const names = groups.filter((g) => value.groups.includes(g.id)).map((g) => g.name);
    if (value.visibility === "public") return names.length ? `${communityName} and ${list(names)}` : communityName;
    if (names.length) return value.visibility === "private" ? list(names) : `${list(names)} (unlisted)`;
    return value.visibility === "private" ? "your private posts" : "an unlisted post";
  }

  // A short badge for a post: icon + "Private · Poets".
  const badge = (visibility, groupNames = []) =>
    `${ICONS[visibility] || ICONS.public}<span>${[LABELS[visibility] || "Public", ...groupNames.map(e)].join(" · ")}</span>`;

  // The last audience used for something (a community's composer, a habit's check-ins).
  const KEY = "tbl.audience";
  function recall(key) {
    try { return JSON.parse(localStorage.getItem(KEY) || "{}")[key] || null; } catch { return null; }
  }
  function remember(key, value) {
    try {
      const all = JSON.parse(localStorage.getItem(KEY) || "{}");
      all[key] = value;
      localStorage.setItem(KEY, JSON.stringify(all));
    } catch { /* private mode: just don't remember */ }
  }
  // A remembered value, minus groups the user has since left.
  const valid = (value, groups) => value && {
    visibility: LABELS[value.visibility] ? value.visibility : "public",
    groups: (value.groups || []).filter((id) => groups.some((g) => g.id === id)),
  };

  // The user's groups (every community), from /api/communities/groups. `mine` includes join
  // requests (status "pending"); postable(skill) is the active ones they're allowed to post in.
  let mine = [];
  async function load() {
    const res = await fetch("/api/communities/groups", { credentials: "same-origin" });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.message || `Request failed (${res.status})`);
    mine = data.mine;
    return mine;
  }
  const postable = (skillId) => mine.filter((g) => g.skill === skillId && g.canPost);

  return { html, read, where, badge, recall, remember, valid, load, postable, ICONS, LABELS,
    get mine() { return mine; }, set mine(v) { mine = v; } };
})();
