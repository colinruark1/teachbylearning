// Groups inside a community: a smaller circle to share with instead of the whole community.
// Routed by api/communities.js (/api/communities/groups/*, /api/communities/invites/*).
// Tables: community_group, group_member, group_invite, group_post (lib/schema.sql).
//
// Roles: owner (one per group) > admin > member. Owners and admins run the group: they edit
// its settings, approve join requests, remove and ban members, make invite links, and pin
// posts or take them out of the group. Only the owner can make or remove admins, hand the
// group to someone else, or delete it.
//
// Group content is for active members only. Non-members of a listed group (access open or
// approval) see its name, description, rules and member count. Invite-only groups don't
// exist for anyone outside them.
import { randomBytes } from "node:crypto";
import { HttpError, bad, str, toId } from "./http.js";
import { pool } from "./db.js";
import { isCommunity, hueFor } from "./communities.js";

export const ACCESS = ["open", "approval", "invite"];
export const POSTING = ["members", "admins"];
const RANK = { member: 1, admin: 2, owner: 3 };
const isAdmin = (m) => m?.status === "active" && RANK[m.role] >= RANK.admin;
const canPost = (g, m) => m?.status === "active" && (g.posting === "members" || isAdmin(m));

const MAX_OWNED = 25;           // groups one account can own
const MAX_INVITES = 50;         // live invite links per group
const MAX_POST_GROUPS = 10;     // groups one post can go to
const notFound = () => { throw new HttpError(404, "That group doesn't exist, or you aren't in it."); };

const ms = (col) => `(extract(epoch from ${col}) * 1000)::float8`;

/* ---------- Loading ---------- */

const GROUP_COLS = `g.id, g.skill, g.name, g.description, g.rules, g.announcement, g.access, g.posting,
  ${ms("g.created_at")} as t,
  (select count(*) from group_member x where x.group_id = g.id and x.status = 'active')::int as members,
  (select count(*) from group_member x where x.group_id = g.id and x.status = 'pending')::int as pending`;

// A group and the viewer's membership row (null if none).
async function load(groupId, userId, db = pool) {
  const { rows: [g] } = await db.query(
    `select ${GROUP_COLS}, m.id as member_id, m.role, m.status
     from community_group g left join group_member m on m.group_id = g.id and m.user_id = $2
     where g.id = $1`, [groupId, userId]);
  if (!g) notFound();
  return { g, m: g.status ? { id: g.member_id, role: g.role, status: g.status } : null };
}

// What the viewer may know about a group. Throws 404 if they can't see it at all.
function out(g, m) {
  const active = m?.status === "active";
  if (!active && m?.status !== "pending" && (g.access === "invite" || m?.status === "banned")) notFound();
  const admin = isAdmin(m);
  return {
    id: Number(g.id), skill: g.skill, name: g.name, description: g.description, rules: g.rules,
    announcement: active ? g.announcement : "",
    access: g.access, posting: g.posting, members: g.members, t: g.t,
    pending: admin ? g.pending : 0,
    role: active ? m.role : null,
    status: m?.status === "banned" ? null : m?.status ?? null,   // active | pending | null
    canPost: canPost(g, m), isAdmin: admin,
  };
}

// The viewer's groups (all communities, or one), plus listed groups in that community they
// could join. Banned members don't see the group in either list.
export async function listGroups(user, skill) {
  if (skill && !isCommunity(skill)) bad("Unknown community.");
  const { rows } = await pool.query(
    `select ${GROUP_COLS}, m.id as member_id, m.role, m.status
     from community_group g left join group_member m on m.group_id = g.id and m.user_id = $1
     where ($2::text is null or g.skill = $2)
       and (m.status in ('active', 'pending')
            or ($2::text is not null and g.access <> 'invite' and m.status is null))
     order by (m.status = 'active') desc nulls last, members desc, g.created_at desc
     limit 300`, [user.id, skill || null]);
  const all = rows.map((g) => out(g, g.status ? { id: g.member_id, role: g.role, status: g.status } : null));
  return { mine: all.filter((g) => g.status), discover: all.filter((g) => !g.status) };
}

// A group page: details, plus the member list for members, and requests, bans and invite
// links for admins.
export async function getGroup(user, groupId) {
  const { g, m } = await load(groupId, user.id);
  const group = out(g, m);
  if (m?.status !== "active") return { group };

  const { rows } = await pool.query(
    `select m.id, m.user_id, m.role, m.status, m.message, ${ms("m.created_at")} as t, u.name
     from group_member m join "user" u on u.id = m.user_id
     where m.group_id = $1 and (m.status = 'active' or $2)
     order by case m.role when 'owner' then 0 when 'admin' then 1 else 2 end, m.created_at`,
    [groupId, isAdmin(m)]);
  const person = (r) => ({ id: Number(r.id), name: r.name || "Member", hue: hueFor(r.user_id), role: r.role, t: r.t, mine: r.user_id === user.id });
  const result = { group, members: rows.filter((r) => r.status === "active").map(person) };
  if (isAdmin(m)) {
    result.requests = rows.filter((r) => r.status === "pending").map((r) => ({ ...person(r), message: r.message }));
    result.banned = rows.filter((r) => r.status === "banned").map(person);
    result.invites = await listInvites(groupId);
  }
  return result;
}

/* ---------- Creating and editing ---------- */

function settings(body, { partial }) {
  const s = {};
  const text = (key, max) => { if (body?.[key] !== undefined || !partial) s[key] = str(body?.[key], max); };
  text("name", 60);
  text("description", 500);
  text("rules", 2000);
  text("announcement", 500);
  if (body?.access !== undefined || !partial) {
    if (!ACCESS.includes(body?.access ?? "approval")) bad("Pick who can join.");
    s.access = body?.access ?? "approval";
  }
  if (body?.posting !== undefined || !partial) {
    if (!POSTING.includes(body?.posting ?? "members")) bad("Pick who can post.");
    s.posting = body?.posting ?? "members";
  }
  if (s.name !== undefined && s.name.length < 3) bad("Give the group a name (at least 3 characters).");
  return s;
}

export async function createGroup(user, body) {
  const skill = body?.skill;
  if (!isCommunity(skill)) bad("Pick the community this group belongs to.");
  const s = settings(body, { partial: false });
  const client = await pool.connect();
  try {
    await client.query("begin");
    const { rows: [{ n }] } = await client.query(
      "select count(*)::int as n from group_member where user_id = $1 and role = 'owner'", [user.id]);
    if (n >= MAX_OWNED) bad(`You already run ${MAX_OWNED} groups. Delete one or hand it to someone else first.`);
    const { rows: [{ id }] } = await client.query(
      `insert into community_group (skill, name, description, rules, announcement, access, posting, created_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
      [skill, s.name, s.description, s.rules, s.announcement, s.access, s.posting, user.id]);
    await client.query(
      "insert into group_member (group_id, user_id, role, status) values ($1, $2, 'owner', 'active')", [id, user.id]);
    await client.query("commit");
    return getGroup(user, id);
  } catch (e) {
    await client.query("rollback");
    throw e;
  } finally {
    client.release();
  }
}

async function requireAdmin(user, groupId) {
  const { g, m } = await load(groupId, user.id);
  if (m?.status !== "active") notFound();
  if (!isAdmin(m)) throw new HttpError(403, "Only the group's admins can do that.");
  return { g, m };
}

export async function updateGroup(user, groupId, body) {
  await requireAdmin(user, groupId);
  const s = settings(body, { partial: true });
  const keys = Object.keys(s);
  if (keys.length) {
    await pool.query(
      `update community_group set ${keys.map((k, i) => `${k} = $${i + 2}`).join(", ")}, updated_at = now() where id = $1`,
      [groupId, ...keys.map((k) => s[k])]);
  }
  return getGroup(user, groupId);
}

export async function deleteGroup(user, groupId) {
  const { m } = await requireAdmin(user, groupId);
  if (m.role !== "owner") throw new HttpError(403, "Only the group's owner can delete it.");
  // Posts stay with their authors; they just aren't in this group any more.
  await pool.query("delete from community_group where id = $1", [groupId]);
  return { ok: true };
}

/* ---------- Joining and leaving ---------- */

export async function joinGroup(user, groupId, body) {
  const { g, m } = await load(groupId, user.id);
  if (m?.status === "banned") throw new HttpError(403, "You can't join this group.");
  if (m?.status === "active" || m?.status === "pending") return getGroup(user, groupId);
  if (g.access === "invite") notFound();
  const status = g.access === "open" ? "active" : "pending";
  await pool.query(
    `insert into group_member (group_id, user_id, role, status, message) values ($1, $2, 'member', $3, $4)
     on conflict (group_id, user_id) do nothing`,
    [groupId, user.id, status, status === "pending" ? str(body?.message, 300) : ""]);
  return getGroup(user, groupId);
}

// Leave a group, or cancel a join request. Bans stay in place.
export async function leaveGroup(user, groupId) {
  const { m } = await load(groupId, user.id);
  if (m?.role === "owner" && m.status === "active") {
    bad("You own this group. Make someone else the owner (under Members) or delete the group first.");
  }
  await pool.query(
    "delete from group_member where group_id = $1 and user_id = $2 and status in ('active', 'pending')", [groupId, user.id]);
  return { ok: true };
}

/* ---------- Managing members ---------- */

const MEMBER_ACTIONS = ["approve", "decline", "remove", "ban", "unban", "promote", "demote", "transfer"];

export async function memberAction(user, groupId, memberId, body) {
  const action = body?.action;
  if (!MEMBER_ACTIONS.includes(action)) bad("Unknown action.");
  const { m: me } = await requireAdmin(user, groupId);
  const { rows: [t] } = await pool.query(
    "select id, user_id, role, status from group_member where id = $1 and group_id = $2", [toId(memberId), groupId]);
  if (!t) throw new HttpError(404, "That person isn't in this group.");
  const self = t.user_id === user.id;
  const ownerOnly = () => { if (me.role !== "owner") throw new HttpError(403, "Only the group's owner can do that."); };
  const outrank = () => { if (self || RANK[me.role] <= RANK[t.role]) throw new HttpError(403, "You can't do that to this member."); };
  const need = (status, msg) => { if (t.status !== status) bad(msg); };
  const q = (sql) => pool.query(sql, [t.id]);

  switch (action) {
    case "approve": need("pending", "There's no request to approve."); await q("update group_member set status = 'active', created_at = now() where id = $1"); break;
    case "decline": need("pending", "There's no request to decline."); await q("delete from group_member where id = $1"); break;
    case "remove": need("active", "They aren't a member."); outrank(); await q("delete from group_member where id = $1"); break;
    case "ban":
      if (t.status === "banned") break;
      if (t.status === "active") outrank();
      await q("update group_member set status = 'banned', role = 'member' where id = $1");
      break;
    case "unban": need("banned", "They aren't banned."); await q("delete from group_member where id = $1"); break;
    case "promote": ownerOnly(); need("active", "They aren't a member."); if (t.role === "member") await q("update group_member set role = 'admin' where id = $1"); break;
    case "demote": ownerOnly(); need("active", "They aren't a member."); if (t.role === "admin") await q("update group_member set role = 'member' where id = $1"); break;
    case "transfer": {
      ownerOnly();
      need("active", "They aren't a member.");
      if (self) break;
      const client = await pool.connect();
      try {
        await client.query("begin");
        await client.query("update group_member set role = 'admin' where group_id = $1 and role = 'owner'", [groupId]);
        await client.query("update group_member set role = 'owner' where id = $1", [t.id]);
        await client.query("commit");
      } catch (e) {
        await client.query("rollback");
        throw e;
      } finally {
        client.release();
      }
      break;
    }
  }
  return getGroup(user, groupId);
}

/* ---------- Invite links ---------- */

const inviteState = (r) =>
  r.revoked_at ? "revoked"
  : r.expires_at && r.expires_at <= new Date() ? "expired"
  : r.max_uses != null && r.uses >= r.max_uses ? "used up"
  : "active";

async function listInvites(groupId) {
  const { rows } = await pool.query(
    `select i.*, ${ms("i.created_at")} as t, ${ms("i.expires_at")} as expires, u.name as by
     from group_invite i left join "user" u on u.id = i.created_by
     where i.group_id = $1 order by i.created_at desc limit 100`, [groupId]);
  return rows.map((r) => ({
    id: Number(r.id), code: r.code, label: r.label, uses: r.uses, maxUses: r.max_uses, expires: r.expires,
    t: r.t, by: r.by || "An admin", state: inviteState(r),
  }));
}

export async function createInvite(user, groupId, body) {
  await requireAdmin(user, groupId);
  const maxUses = body?.maxUses == null || body.maxUses === "" ? null : Number(body.maxUses);
  if (maxUses != null && !(Number.isInteger(maxUses) && maxUses >= 1 && maxUses <= 1000)) bad("Uses should be between 1 and 1000.");
  const days = body?.expiresDays == null || body.expiresDays === "" ? null : Number(body.expiresDays);
  if (days != null && !(days > 0 && days <= 365)) bad("Links can last up to a year.");
  const { rows: [{ n }] } = await pool.query(
    `select count(*)::int as n from group_invite where group_id = $1 and revoked_at is null
       and (expires_at is null or expires_at > now()) and (max_uses is null or uses < max_uses)`, [groupId]);
  if (n >= MAX_INVITES) bad(`This group already has ${MAX_INVITES} working links. Turn some off first.`);
  await pool.query(
    `insert into group_invite (group_id, code, label, created_by, max_uses, expires_at)
     values ($1, $2, $3, $4, $5, case when $6::float8 is null then null else now() + make_interval(secs => $6::float8 * 86400) end)`,
    [groupId, randomBytes(12).toString("base64url"), str(body?.label, 60), user.id, maxUses, days]);
  return getGroup(user, groupId);
}

export async function revokeInvite(user, groupId, inviteId) {
  await requireAdmin(user, groupId);
  await pool.query("update group_invite set revoked_at = coalesce(revoked_at, now()) where id = $1 and group_id = $2", [toId(inviteId), groupId]);
  return getGroup(user, groupId);
}

const codeOk = (code) => /^[A-Za-z0-9_-]{8,40}$/.test(code || "");
const badLink = () => { throw new HttpError(404, "This invite link has expired or was turned off. Ask the group for a new one."); };

// What an invite link's page shows before joining.
export async function invitePreview(user, code) {
  if (!codeOk(code)) badLink();
  const { rows: [i] } = await pool.query("select * from group_invite where code = $1", [code]);
  if (!i) badLink();
  const { g, m } = await load(i.group_id, user.id);
  if (m?.status === "banned") throw new HttpError(403, "You can't join this group.");
  if (m?.status !== "active" && inviteState(i) !== "active") badLink();
  return {
    group: { id: Number(g.id), skill: g.skill, name: g.name, description: g.description, rules: g.rules, members: g.members, access: g.access },
    member: m?.status === "active",
  };
}

// Join by link: no approval needed. Counts one use, unless they're already in.
export async function acceptInvite(user, code) {
  if (!codeOk(code)) badLink();
  const client = await pool.connect();
  try {
    await client.query("begin");
    const { rows: [i] } = await client.query("select * from group_invite where code = $1 for update", [code]);
    if (!i) badLink();
    const { rows: [m] } = await client.query(
      "select status from group_member where group_id = $1 and user_id = $2 for update", [i.group_id, user.id]);
    if (m?.status === "banned") throw new HttpError(403, "You can't join this group.");
    if (m?.status !== "active") {
      if (inviteState(i) !== "active") badLink();
      await client.query(
        `insert into group_member (group_id, user_id, role, status, invite_id) values ($1, $2, 'member', 'active', $3)
         on conflict (group_id, user_id) do update set status = 'active', invite_id = $3, created_at = now()`,
        [i.group_id, user.id, i.id]);
      await client.query("update group_invite set uses = uses + 1 where id = $1", [i.id]);
    }
    await client.query("commit");
    return { groupId: Number(i.group_id) };
  } catch (e) {
    await client.query("rollback");
    throw e;
  } finally {
    client.release();
  }
}

/* ---------- Posts in groups ---------- */

// Checks the groups a post is going to: the author must be an active member who's allowed
// to post there, and each group must be in the post's community. Returns the ids.
export async function postableGroups(user, skill, raw, db = pool) {
  if (raw == null) return [];
  if (!Array.isArray(raw)) bad("Pick the groups as a list.");
  const ids = [...new Set(raw.map(toId))];
  if (ids.length > MAX_POST_GROUPS) bad(`A post can go to at most ${MAX_POST_GROUPS} groups.`);
  if (!ids.length) return [];
  const { rows } = await db.query(
    `select g.id, g.name, g.skill, g.posting, m.role, m.status
     from community_group g join group_member m on m.group_id = g.id and m.user_id = $1
     where g.id = any($2)`, [user.id, ids]);
  for (const id of ids) {
    const g = rows.find((r) => Number(r.id) === id);
    if (!g || g.status !== "active") bad("You can only post to groups you're in.");
    if (g.skill !== skill) bad(`${g.name} is in a different community.`);
    if (!canPost(g, g)) bad(`Only admins can post in ${g.name}.`);
  }
  return ids;
}

// Replaces the groups a post is in. Groups it stays in keep their pins.
export async function setPostGroups(db, postId, ids) {
  await db.query("delete from group_post where post_id = $1 and not (group_id = any($2))", [postId, ids]);
  if (ids.length) {
    await db.query(
      `insert into group_post (group_id, post_id) select unnest($2::bigint[]), $1 on conflict do nothing`, [postId, ids]);
  }
}

// Members only: throws 404 for everyone else. Returns { g, m }.
export async function requireMember(user, groupId) {
  const { g, m } = await load(groupId, user.id);
  if (m?.status !== "active") notFound();
  return { g, m };
}

// Admins: pin a post to the top of the group (toggles), or take it out of the group.
// Taking it out doesn't delete it; the author still has it.
export async function moderatePost(user, groupId, postId, action) {
  await requireAdmin(user, groupId);
  const sql = action === "pin"
    ? "update group_post set pinned_at = case when pinned_at is null then now() end where group_id = $1 and post_id = $2 returning pinned_at"
    : "delete from group_post where group_id = $1 and post_id = $2 returning null as pinned_at";
  const { rows: [r] } = await pool.query(sql, [groupId, toId(postId)]);
  if (!r) throw new HttpError(404, "That post isn't in this group.");
  return { pinned: Boolean(r.pinned_at) };
}
