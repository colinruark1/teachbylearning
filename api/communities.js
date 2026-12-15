// Community posts and groups. vercel.json rewrites /api/communities/<path> to
// /api/communities?__path=<path>. Group rules live in lib/groups.js.
//
// Who can see a post: its author; everyone signed in if it's public (in feeds) or unlisted
// (by link only); and the members of every group it's in. See visibleSql.
//
// Posts
//   GET    posts                          public posts in every community, plus your own
//   POST   posts                          write a post: { skill, sub, kind: progress|thread, title, body,
//                                         minutes, photos: [JPEG data URLs], strava, visibility, groups: [ids] }
//   GET    posts/:id                      one post you can see (links to unlisted posts land here)
//   DELETE posts/:id                      delete your own post (a check-in stays in your log)
//   POST   posts/:id/audience             { visibility, groups } → change who can see your post
//   POST   posts/:id/like                 toggle your like → { likes, liked }
//   POST   posts/:id/comments             { body } → the new comment
//   DELETE posts/:id/comments/:cid        delete a comment (yours, or any on your post)
//   GET    posts/:id/photo                a check-in post's photo (the check-in's proof photo)
//   GET    posts/:id/media/:n             photo n of a post written on the Communities page
//   POST   posts/:id/media/:n/original    author: { photo } → keep photo n's clean original (it was
//                                         watermarked). Sent one at a time, after the post, to stay
//                                         under the request size limit. Replaces any earlier one.
//   GET    posts/:id/media/:n/original    author: photo n's clean original
//   POST   share                          { checkinId, body, shareNotes, visibility, groups } → posts one of your
//                                         check-ins to the community its commitment shares to (once)
// Community membership
//   GET    members                        { joined: [skill ids], counts: { skill: member count } }
//   POST   members/:skill                 join a community (joining twice is fine) → same shape as GET
//   DELETE members/:skill                 leave it → same shape as GET
// Daily challenges (written on the admin dashboard)
//   GET    challenges?day=YYYY-MM-DD      for your local date: { challenges: { skill: { title, body, steps } },
//                                         done: { skill: your response's post id },
//                                         credit: { skill: [{ habit, name }] } (commitments it can count
//                                         toward), video: can videos be uploaded, userId }
//   POST   challenges/:skill              submit your response, once per challenge: { day, before, questions,
//                                         ideas, shareNotes, body, minutes, habit, photos, video, audio,
//                                         audioSec, visibility, groups } → the post. Also adds a check-in (habit credit)
//   POST   challenges/:skill/video        { day, type, size } → { url, ref }: PUT the video to url, then
//                                         submit with video: ref
// Groups
//   GET    groups[?skill=]                { mine, discover }: your groups, and listed ones in that community
//   POST   groups                         { skill, name, description, rules, access, posting } → create (you own it)
//   GET    groups/:id                     the group; members see the member list, admins also see
//                                         requests, bans and invite links
//   POST   groups/:id                     admins: edit settings (any of the create fields, plus announcement)
//   DELETE groups/:id                     owner: delete the group (its posts stay with their authors)
//   GET    groups/:id/posts               members: the group's feed (pinned posts flagged)
//   POST   groups/:id/join                { message } → join (open) or ask to join (approval)
//   POST   groups/:id/leave               leave, or cancel a request
//   POST   groups/:id/members/:mid        admins: { action: approve|decline|remove|ban|unban|promote|demote|transfer }
//   POST   groups/:id/invites             admins: { label, maxUses, expiresDays } → new invite link
//   DELETE groups/:id/invites/:iid        admins: turn a link off
//   POST   groups/:id/posts/:pid/pin      admins: pin or unpin a post
//   POST   groups/:id/posts/:pid/remove   admins: take a post out of the group
//   GET    invites/:code                  what an invite link leads to
//   POST   invites/:code                  join by invite link → { groupId }
import { randomUUID } from "node:crypto";
import { HttpError, bad, json, str, requireUser, readBody, handler, fileResponse, toId, jpegFromDataUrl, audioFromDataUrl } from "../lib/http.js";
import { pool } from "../lib/db.js";
import { storage } from "../lib/storage/index.js";
import { COMMUNITIES, isCommunity, shareTarget, hueFor } from "../lib/communities.js";
import * as groups from "../lib/groups.js";
import { challengesOn, currentDay } from "../lib/challenges.js";
import { HABITS } from "../lib/habits.js";

const LIMIT = 300;
const MAX_PHOTOS = 4;
const VISIBILITY = ["public", "unlisted", "private"];

// SQL: can user $1 see post p?
const visibleSql = `(p.user_id = $1 or p.visibility in ('public', 'unlisted') or exists (
  select 1 from group_post vg join group_member vm on vm.group_id = vg.group_id and vm.user_id = $1 and vm.status = 'active'
  where vg.post_id = p.id))`;

/* ---------- Community membership ---------- */

// The communities you've joined, and how many members each community has.
async function memberships(user) {
  const { rows } = await pool.query(
    "select skill, count(*)::int as n, bool_or(user_id = $1) as mine from community_member group by skill", [user.id]);
  const live = rows.filter((r) => isCommunity(r.skill));
  return {
    joined: live.filter((r) => r.mine).map((r) => r.skill),
    counts: Object.fromEntries(live.map((r) => [r.skill, r.n])),
  };
}

async function setMembership(user, skill, join) {
  if (!isCommunity(skill)) throw new HttpError(404, "Unknown community.");
  await pool.query(join
    ? "insert into community_member (user_id, skill) values ($1, $2) on conflict do nothing"
    : "delete from community_member where user_id = $1 and skill = $2", [user.id, skill]);
  return memberships(user);
}

/* ---------- Reading ---------- */

// Posts in the shape communities.js renders.
//   { id }     one post, if the user can see it
//   { group }  a group's feed (the caller has checked membership), pinned first
//   {}         public posts plus the user's own
async function listPosts(user, { id = null, group = null } = {}) {
  const where = id ? `p.id = $2 and ${visibleSql}` : group ? "true" : "(p.visibility = 'public' or p.user_id = $1)";
  const params = [user.id, ...(id ? [id] : group ? [group] : [])];
  const { rows: posts } = await pool.query(
    `select p.id, p.skill, p.sub, p.kind, p.title, p.body, p.habit_notes as "habitNotes", p.minutes, p.visibility, p.user_id, u.name,
            case when p.user_id = $1 then p.strava end as strava,
            (extract(epoch from p.created_at) * 1000)::float8 as t,
            coalesce(c.proof_type = 'photo', false) as photo,
            case when c.proof_type = 'photo' then nullif(c.proof_transcript, '') end as transcript,
            (select count(*) from community_post_media pm where pm.post_id = p.id)::int as photos,
            array(select pm.position::int from community_post_media pm where pm.post_id = p.id and pm.kind = 'video') as videos,
            (select min(pm.position)::int from community_post_media pm where pm.post_id = p.id and pm.kind = 'audio') as audio,
            p.challenge, p.challenge_day as "challengeDay", dc.body as "challengeBody", dc.steps as "challengeSteps",
            (select count(*) from community_like l where l.post_id = p.id)::int as likes,
            exists (select 1 from community_like l where l.post_id = p.id and l.user_id = $1) as liked,
            ${group ? "gp.pinned_at is not null" : "false"} as pinned
     from community_post p
     join "user" u on u.id = p.user_id
     left join habit_checkin c on c.id = p.checkin_id
     left join daily_challenge dc on dc.skill = p.skill and dc.day = p.challenge_day
     ${group ? "join group_post gp on gp.post_id = p.id and gp.group_id = $2" : ""}
     where ${where}
     order by ${group ? "gp.pinned_at desc nulls last," : ""} p.created_at desc
     limit ${LIMIT}`, params);
  if (!posts.length) return [];
  const ids = posts.map((p) => p.id);

  const { rows: comments } = await pool.query(
    `select cm.id, cm.post_id, cm.user_id, cm.body, u.name,
            (extract(epoch from cm.created_at) * 1000)::float8 as t
     from community_comment cm join "user" u on u.id = cm.user_id
     where cm.post_id = any($1) order by cm.created_at`, [ids]);
  const byPost = {};
  for (const c of comments) {
    (byPost[c.post_id] ??= []).push({
      id: Number(c.id), user: c.name || "Member", hue: hueFor(c.user_id), body: c.body, t: c.t, mine: c.user_id === user.id,
    });
  }

  // The groups each post is in, as far as this user may know: all of them for the author,
  // otherwise only groups the user is in.
  const { rows: inGroups } = await pool.query(
    `select gp.post_id, g.id, g.name from group_post gp
     join community_group g on g.id = gp.group_id
     join community_post p on p.id = gp.post_id
     where gp.post_id = any($2) and (p.user_id = $1 or exists (
       select 1 from group_member m where m.group_id = g.id and m.user_id = $1 and m.status = 'active'))
     order by g.name`, [user.id, ids]);
  const groupsOf = {};
  for (const r of inGroups) (groupsOf[r.post_id] ??= []).push({ id: Number(r.id), name: r.name });

  return posts.map((p) => ({
    id: Number(p.id), kind: p.kind, skill: p.skill, sub: p.sub, title: p.title, body: p.body, minutes: p.minutes,
    visibility: p.visibility, groups: groupsOf[p.id] || [], pinned: p.pinned, strava: p.strava, habitNotes: p.habitNotes,
    challenge: challengeOf(p, user), photo: p.photo, photos: p.photos, videos: p.videos, audio: p.audio, transcript: p.transcript,
    user: p.name || "Member", hue: hueFor(p.user_id), mine: p.user_id === user.id, t: p.t,
    likes: p.likes, liked: p.liked, comments: byPost[p.id] || [],
  }));
}

// A challenge response's title, day and notes. Notes kept private go only to the author.
function challengeOf(p, user) {
  if (!p.challenge) return null;
  const { title, before, questions, ideas, shareNotes, audioSec } = p.challenge;
  const notes = shareNotes || p.user_id === user.id;
  return {
    title, skill: p.skill, day: p.challengeDay, shareNotes, audioSec,
    details: p.challenge.details ?? p.challengeBody ?? "",
    steps: p.challenge.steps ?? p.challengeSteps ?? [],
    before: notes ? before : "", questions: notes ? questions : [], ideas: notes ? ideas : [],
  };
}

async function onePost(user, id) {
  const [p] = await listPosts(user, { id });
  if (!p) throw new HttpError(404, "This post was deleted, or it isn't shared with you.");
  return p;
}

// 404 unless the user can see the post.
async function requireVisible(user, id) {
  const { rowCount } = await pool.query(`select 1 from community_post p where p.id = $2 and ${visibleSql}`, [user.id, id]);
  if (!rowCount) throw new HttpError(404, "This post was deleted, or it isn't shared with you.");
}

/* ---------- Writing ---------- */

const visibilityOf = (v) => {
  if (v == null) return "public";
  if (!VISIBILITY.includes(v)) bad("Pick who can see this post.");
  return v;
};

// A Strava activity as communities.js attaches it (only ever shown back to its author).
function stravaOf(a) {
  if (!a || typeof a !== "object") return null;
  const num = (v) => (Number.isFinite(v) ? v : null);
  return {
    stravaId: /^\d{1,20}$/.test(String(a.stravaId ?? "")) ? String(a.stravaId) : null,
    name: str(a.name, 200), type: str(a.type, 40),
    distanceKm: num(a.distanceKm), movingSec: num(a.movingSec), elevM: num(a.elevM), seed: num(a.seed),
    route: typeof a.route === "string" && /^[\d., -]{0,8000}$/.test(a.route) ? a.route : null,
  };
}

const postAudio = (skill, raw) => {
  if (!raw) return null;
  if (skill !== "speaking") bad("Audio uploads are for Public Speaking.");
  return audioFromDataUrl(raw);
};

async function createPost(user, body) {
  const skill = body?.skill;
  if (!isCommunity(skill)) bad("Unknown community.");
  const sub = COMMUNITIES[skill].includes(body?.sub) ? body.sub : COMMUNITIES[skill][0];
  const kind = body?.kind === "thread" ? "thread" : "progress";
  const title = kind === "thread" ? str(body?.title, 140) : null;
  if (kind === "thread" && !title) bad("Give your discussion a title.");
  const text = str(body?.body, 4000);
  const m = Number(body?.minutes);
  const minutes = kind === "progress" && Number.isFinite(m) && m >= 1 ? Math.min(Math.round(m), 1440) : null;
  const raw = Array.isArray(body?.photos) ? body.photos : [];
  if (raw.length > MAX_PHOTOS) bad(`You can attach up to ${MAX_PHOTOS} photos.`);
  const photos = raw.map((d) => jpegFromDataUrl(d));
  const strava = kind === "progress" ? stravaOf(body?.strava) : null;
  const audio = kind === "progress" ? postAudio(skill, body?.audio) : null;
  if (kind === "progress" && !text && !photos.length && !audio && !strava) bad("Write something or attach a photo, audio file or activity.");
  const visibility = visibilityOf(body?.visibility);
  const groupIds = await groups.postableGroups(user, skill, body?.groups);
  return insertPost(user, { skill, sub, kind, title, text, minutes, visibility, strava }, { photos, audio, groupIds });
}

// One shared draft can create separate, independently visible copies in the same community.
async function createPostBatch(user, body) {
  const { skill, batchId, destinations, media } = body || {};
  if (!isCommunity(skill)) bad("Unknown community.");
  if (typeof batchId !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(batchId)) bad("Missing post draft ID.");
  if (!Array.isArray(destinations) || !destinations.length || destinations.length > 10) bad("Choose 1 to 10 destinations.");
  const sub = COMMUNITIES[skill].includes(body.sub) ? body.sub : COMMUNITIES[skill][0];
  const text = str(body.body, 4000);
  const minutes = Math.min(1440, Math.max(0, Math.round(Number(body.minutes)) || 0)) || null;
  const strava = stravaOf(body.strava);
  const audio = postAudio(skill, body.audio);
  const photoSets = ["clean", "marked"].map((key) => {
    const raw = media?.[key] ?? [];
    if (!Array.isArray(raw) || raw.length > MAX_PHOTOS || raw.length + Number(Boolean(audio)) > MAX_PHOTOS) bad(`You can attach up to ${MAX_PHOTOS} files.`);
    return raw.map((d) => jpegFromDataUrl(d));
  });
  const used = new Set();
  const entries = destinations.map((d) => {
    const target = d?.target;
    const visibility = target === "public" || target === "unlisted" ? target : "private";
    const groupIds = ["public", "unlisted", "private"].includes(target) ? [] : [toId(target)];
    const key = groupIds.length ? String(groupIds[0]) : target;
    if (used.has(key)) bad("Choose each destination once.");
    used.add(key);
    const photos = photoSets[d?.watermark === true ? 1 : 0];
    if (!text && !photos.length && !audio && !strava) bad("Add content for every destination.");
    return { post: { skill, sub, kind: "progress", text, minutes, visibility, strava }, options: { photos, audio, groupIds } };
  });
  const ids = await insertPosts(user, entries, batchId.toLowerCase());
  return { posts: await Promise.all(ids.map((id) => onePost(user, id))) };
}

async function insertPost(user, post, options) {
  const [id] = await insertPosts(user, [{ post, options }]);
  return onePost(user, id);
}

// Each copy owns its files so deleting it can't break another audience's copy.
async function insertPosts(user, entries, batchId = null) {
  const stored = [];
  const client = await pool.connect();
  try {
    await client.query("begin");
    if (batchId) {
      await client.query("select pg_advisory_xact_lock(hashtext($1), hashtext($2))", [user.id, batchId]);
      const { rows } = await client.query("select id from community_post where user_id = $1 and post_batch = $2 order by id", [user.id, batchId]);
      if (rows.length) {
        await client.query("commit");
        return rows.map((row) => Number(row.id));
      }
      for (const { post, options } of entries) {
        await groups.postableGroups(user, post.skill, options.groupIds, client);
      }
    }
    const ids = [];
    for (const { post: p, options } of entries) {
      const { photos = [], video = null, audio = null, groupIds = [], checkin = null } = options;
      const files = [];
      for (const bytes of photos) {
        files.push({ ...await storage.put(`post/${user.id}/${randomUUID()}.jpg`, bytes, "image/jpeg"), kind: "photo" });
        stored.push(files.at(-1));
      }
      if (audio) {
        files.push({ ...await storage.put(`audio/${user.id}/${randomUUID()}.${audio.ext}`, audio.bytes, audio.type), kind: "audio" });
        stored.push(files.at(-1));
      }
      if (video) files.push({ ...video, kind: "video" });
      let checkinId = null;
      if (checkin) {
        const { rows: [c] } = await client.query(
          `insert into habit_checkin (user_id, habit, day, proof_type, proof, details, reflection)
           values ($1, $2, $3, 'challenge', $4, $5, $6) returning id`,
          [user.id, checkin.habit, checkin.day, checkin.title, checkin.details, checkin.reflection]);
        checkinId = c.id;
      }
      const { rows: [{ id }] } = await client.query(
        `insert into community_post (user_id, skill, sub, kind, title, body, minutes, visibility, strava, checkin_id, challenge_day, challenge, post_batch)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) returning id`,
        [user.id, p.skill, p.sub, p.kind, p.title ?? null, p.text, p.minutes, p.visibility, p.strava ?? null,
          checkinId, p.challengeDay ?? null, p.challenge ?? null, batchId]);
      for (const [i, f] of files.entries()) {
        await client.query("insert into community_post_media (post_id, position, storage, ref, kind) values ($1, $2, $3, $4, $5)", [id, i, f.provider, f.ref, f.kind]);
      }
      await groups.setPostGroups(client, id, groupIds);
      ids.push(Number(id));
    }
    await client.query("commit");
    return ids;
  } catch (e) {
    await client.query("rollback").catch(() => {});
    for (const f of stored) await storage.remove(f.provider, [f.ref]).catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/* ---------- Daily challenge responses ---------- */

const VIDEO_EXT = { "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm" };
const MAX_VIDEO_BYTES = 50 * 1024 * 1024; // same as the bucket's limit (lib/storage/supabase.js)

// Active commitments a challenge in each community can count toward: the ones that share there
// or whose habit belongs there. { skill: [{ habit, name }] }
async function creditOptions(user) {
  const { rows } = await pool.query("select habit, community from habit_commitment where user_id = $1 and active order by time_local", [user.id]);
  const out = {};
  for (const { habit, community } of rows) {
    for (const skill of new Set([community, HABITS[habit]?.community])) {
      if (skill && isCommunity(skill)) (out[skill] ??= []).push({ habit, name: HABITS[habit]?.name ?? habit });
    }
  }
  return out;
}

async function myChallenges(user, day) {
  const challenges = await challengesOn(day);
  const [{ rows }, credit, video] = await Promise.all([
    pool.query("select skill, id from community_post where user_id = $1 and challenge_day = $2", [user.id, day]),
    creditOptions(user), storage.acceptsVideo()]);
  return { challenges, done: Object.fromEntries(rows.map((r) => [r.skill, Number(r.id)])), credit, video, userId: user.id };
}

// The challenge a member is responding to: it must exist, and they can respond only once.
async function openChallenge(user, skill, rawDay) {
  const day = currentDay(rawDay);
  const challenge = (await challengesOn(day))[skill];
  if (!challenge) throw new HttpError(404, "This challenge isn't available any more.");
  const { rowCount } = await pool.query(
    "select 1 from community_post where user_id = $1 and skill = $2 and challenge_day = $3", [user.id, skill, day]);
  if (rowCount) throw new HttpError(409, ALREADY_DONE);
  return { day, challenge };
}
const ALREADY_DONE = "You've already submitted this challenge. Your response is in the Daily challenge section.";

async function challengeVideoUrl(user, skill, body) {
  await openChallenge(user, skill, body?.day);
  const ext = VIDEO_EXT[body?.type];
  if (!ext) bad("Videos can be MP4, MOV or WebM files.");
  if (!(Number(body?.size) > 0 && Number(body.size) <= MAX_VIDEO_BYTES)) bad("That video is too large. Videos can be up to 50 MB.");
  if (!(await storage.acceptsVideo())) throw new HttpError(503, "Video uploads aren't available right now. Add photos instead.");
  const { url, ref } = await storage.uploadUrl(`video/${user.id}/${randomUUID()}.${ext}`);
  return { url, ref };
}

// An uploaded video this user may attach, as { provider, ref }. The path says whose it is.
async function uploadedVideo(user, ref) {
  const [folder, owner, file, ...rest] = String(ref).split("/");
  if (folder !== "video" || owner !== user.id || rest.length || !/^[\w-]{36}\.(mp4|mov|webm)$/.test(file || "")) bad("Upload the video again.");
  if (!(await storage.acceptsVideo())) throw new HttpError(503, "Video uploads aren't available right now. Remove the video and try again.");
  if (!(await storage.stat(storage.id, ref))) bad("The video didn't finish uploading. Try again.");
  return { provider: storage.id, ref };
}

const bullets = (v) => (Array.isArray(v) ? v : []).map((x) => str(x, 300)).filter(Boolean).slice(0, 20);

async function submitChallenge(user, skill, body) {
  const { day, challenge } = await openChallenge(user, skill, body?.day);
  const text = str(body?.body, 10000);
  const raw = Array.isArray(body?.photos) ? body.photos : [];
  if (raw.length + (body?.video ? 1 : 0) > MAX_PHOTOS) bad(`You can attach up to ${MAX_PHOTOS} files.`);
  const photos = raw.map((d) => jpegFromDataUrl(d));
  const audio = body?.audio ? audioFromDataUrl(body.audio) : null;
  if (!text && !photos.length && !body?.video && !audio) bad("Add your work first: write something or upload a file.");
  const m = Math.round(Number(body?.minutes));
  const minutes = m >= 1 ? Math.min(m, 1440) : 1;
  const visibility = visibilityOf(body?.visibility);
  const groupIds = await groups.postableGroups(user, skill, body?.groups);
  const habit = (await creditOptions(user))[skill]?.find((o) => o.habit === body?.habit)?.habit ?? "challenge";
  const video = body?.video ? await uploadedVideo(user, body.video) : null;
  const { title } = challenge;
  try {
    return await insertPost(user, {
      skill, sub: COMMUNITIES[skill][0], kind: "progress", text, minutes, visibility, challengeDay: day,
      challenge: {
        title, details: challenge.body, steps: challenge.steps, before: str(body?.before, 4000), questions: bullets(body?.questions), ideas: bullets(body?.ideas),
        shareNotes: body?.shareNotes === true,
        audioSec: audio ? Math.min(Math.max(Math.round(Number(body?.audioSec)) || 0, 0), 3600) : 0,
      },
    }, { photos, video, audio, groupIds, checkin: { habit, day, title, details: { challenge: title, skill, minutes }, reflection: text.slice(0, 4000) } });
  } catch (e) {
    if (e.code === "23505" && e.constraint === "community_post_challenge") throw new HttpError(409, ALREADY_DONE); // sent twice at once
    if (e.code === "23505" && e.constraint === "community_post_media_video") bad("Upload the video again.");
    throw e;
  }
}

async function shareCheckin(user, body) {
  const checkinId = toId(body?.checkinId);
  const { rows } = await pool.query(
    `select c.habit, c.details, c.reflection, m.community
     from habit_checkin c
     left join habit_commitment m on m.user_id = c.user_id and m.habit = c.habit
     where c.id = $1 and c.user_id = $2`, [checkinId, user.id]);
  const r = rows[0];
  if (!r) throw new HttpError(404, "That check-in doesn't exist.");
  const target = shareTarget(r.habit, r.community, r.details);
  if (!target) bad("This habit isn't shared to a community. Pick one under Edit commitments.");

  const text = str(body?.body, 4000);
  const notes = body?.shareNotes === true ? str(r.reflection, 4000) || null : null;
  const m = Number(r.details?.minutes);
  const minutes = Number.isFinite(m) && m >= 1 ? Math.min(Math.round(m), 1440) : null;
  const visibility = visibilityOf(body?.visibility);
  const groupIds = await groups.postableGroups(user, target.skill, body?.groups);
  // One post per check-in: sharing again (e.g. a retry) returns the existing post unchanged.
  const client = await pool.connect();
  try {
    await client.query("begin");
    const { rows: [added] } = await client.query(
      `insert into community_post (user_id, skill, sub, body, minutes, checkin_id, visibility, habit_notes)
       values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict (checkin_id) do nothing returning id`,
      [user.id, target.skill, target.sub, text, minutes, checkinId, visibility, notes]);
    if (added) await groups.setPostGroups(client, added.id, groupIds);
    await client.query("commit");
  } catch (e) {
    await client.query("rollback");
    throw e;
  } finally {
    client.release();
  }
  const { rows: [post] } = await pool.query("select id from community_post where checkin_id = $1", [checkinId]);
  return onePost(user, Number(post.id));
}

async function setAudience(user, id, body) {
  const { rows: [p] } = await pool.query("select skill from community_post where id = $1 and user_id = $2", [id, user.id]);
  if (!p) throw new HttpError(404, "Not found.");
  const visibility = visibilityOf(body?.visibility);
  const groupIds = await groups.postableGroups(user, p.skill, body?.groups);
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("update community_post set visibility = $2 where id = $1", [id, visibility]);
    await groups.setPostGroups(client, id, groupIds);
    await client.query("commit");
  } catch (e) {
    await client.query("rollback");
    throw e;
  } finally {
    client.release();
  }
  return onePost(user, id);
}

async function deletePost(user, id) {
  const { rows: media } = await pool.query(
    `select pm.storage, pm.ref, pm.original_storage, pm.original_ref
     from community_post_media pm join community_post p on p.id = pm.post_id
     where p.id = $1 and p.user_id = $2`, [id, user.id]);
  const { rowCount } = await pool.query("delete from community_post where id = $1 and user_id = $2", [id, user.id]);
  if (!rowCount) throw new HttpError(404, "Not found.");
  const files = media.flatMap((f) => [[f.storage, f.ref], ...(f.original_ref ? [[f.original_storage, f.original_ref]] : [])]);
  for (const [provider, ref] of files) await storage.remove(provider, [ref]).catch((e) => console.error("storage remove:", e.message));
  return { ok: true };
}

async function toggleLike(user, id) {
  await requireVisible(user, id);
  const { rowCount } = await pool.query("delete from community_like where post_id = $1 and user_id = $2", [id, user.id]);
  if (!rowCount) {
    await pool.query("insert into community_like (post_id, user_id) values ($1, $2) on conflict do nothing", [id, user.id]);
  }
  const { rows: [r] } = await pool.query(
    "select count(*)::int as likes from community_like where post_id = $1", [id]);
  return { likes: r.likes, liked: !rowCount };
}

async function addComment(user, id, body) {
  const text = str(body?.body, 1000);
  if (!text) bad("Write a comment first.");
  await requireVisible(user, id);
  const { rows } = await pool.query(
    `insert into community_comment (post_id, user_id, body) values ($1, $2, $3)
     returning id, (extract(epoch from created_at) * 1000)::float8 as t`, [id, user.id, text]);
  return { id: Number(rows[0].id), user: user.name || "Member", hue: hueFor(user.id), body: text, t: rows[0].t, mine: true };
}

async function deleteComment(user, postId, commentId) {
  const { rowCount } = await pool.query(
    `delete from community_comment cm using community_post p
     where cm.id = $2 and cm.post_id = $1 and p.id = cm.post_id and (cm.user_id = $3 or p.user_id = $3)`,
    [postId, commentId, user.id]);
  if (!rowCount) throw new HttpError(404, "Not found.");
  return { ok: true };
}

// A check-in post's photo is its check-in's proof photo.
async function postPhoto(user, id) {
  await requireVisible(user, id);
  const { rows } = await pool.query(
    `select c.proof, c.proof_storage from community_post p
     join habit_checkin c on c.id = p.checkin_id and c.proof_type = 'photo'
     where p.id = $1`, [id]);
  if (!rows[0]) throw new HttpError(404, "Not found.");
  return fileResponse(await storage.open(rows[0].proof_storage, rows[0].proof));
}

async function postMedia(user, id, n, request) {
  await requireVisible(user, id);
  const { rows } = await pool.query(
    "select storage, ref from community_post_media where post_id = $1 and position = $2", [id, n]);
  if (!rows[0]) throw new HttpError(404, "Not found.");
  return fileResponse(await storage.open(rows[0].storage, rows[0].ref), request);
}

// Keeps the clean original of a watermarked post photo. Author only; a later upload replaces it.
async function saveMediaOriginal(user, id, n, body) {
  const bytes = jpegFromDataUrl(body?.photo);
  const { rows } = await pool.query(
    `select pm.original_storage, pm.original_ref from community_post_media pm
     join community_post p on p.id = pm.post_id
     where pm.post_id = $1 and pm.position = $2 and p.user_id = $3`, [id, n, user.id]);
  if (!rows[0]) throw new HttpError(404, "Not found.");
  const f = await storage.put(`original/${user.id}/${randomUUID()}.jpg`, bytes, "image/jpeg");
  try {
    await pool.query(
      "update community_post_media set original_storage = $3, original_ref = $4 where post_id = $1 and position = $2",
      [id, n, f.provider, f.ref]);
  } catch (e) {
    await storage.remove(f.provider, [f.ref]).catch(() => {});
    throw e;
  }
  const old = rows[0];
  if (old.original_ref) await storage.remove(old.original_storage, [old.original_ref]).catch((e) => console.error("storage remove:", e.message));
  return { ok: true };
}

async function mediaOriginal(user, id, n) {
  const { rows } = await pool.query(
    `select pm.original_storage, pm.original_ref from community_post_media pm
     join community_post p on p.id = pm.post_id
     where pm.post_id = $1 and pm.position = $2 and p.user_id = $3 and pm.original_ref is not null`, [id, n, user.id]);
  if (!rows[0]) throw new HttpError(404, "Not found.");
  return fileResponse(await storage.open(rows[0].original_storage, rows[0].original_ref));
}

/* ---------- Router ---------- */

async function route(request, path) {
  const user = await requireUser(request);
  const m = request.method;
  const body = await readBody(request);
  const url = new URL(request.url);
  const is = (method, re) => {
    if (m !== method) return null;
    const match = path.match(re);
    return match && match.slice(1);
  };
  let a;

  // Posts
  if (is("GET", /^posts$/)) return json({ posts: await listPosts(user) });
  if (is("POST", /^posts\/batch$/)) return json(await createPostBatch(user, body), 201);
  if (is("POST", /^posts$/)) return json(await createPost(user, body), 201);
  if (is("POST", /^share$/)) return json(await shareCheckin(user, body), 201);
  if ((a = is("GET", /^posts\/(\d+)$/))) return json(await onePost(user, toId(a[0])));
  if ((a = is("DELETE", /^posts\/(\d+)$/))) return json(await deletePost(user, toId(a[0])));
  if ((a = is("POST", /^posts\/(\d+)\/audience$/))) return json(await setAudience(user, toId(a[0]), body));
  if ((a = is("POST", /^posts\/(\d+)\/like$/))) return json(await toggleLike(user, toId(a[0])));
  if ((a = is("POST", /^posts\/(\d+)\/comments$/))) return json(await addComment(user, toId(a[0]), body), 201);
  if ((a = is("DELETE", /^posts\/(\d+)\/comments\/(\d+)$/))) return json(await deleteComment(user, toId(a[0]), toId(a[1])));
  if ((a = is("GET", /^posts\/(\d+)\/photo$/))) return postPhoto(user, toId(a[0]));
  if ((a = is("GET", /^posts\/(\d+)\/media\/(\d+)$/))) return postMedia(user, toId(a[0]), Number(a[1]), request);
  if ((a = is("POST", /^posts\/(\d+)\/media\/(\d+)\/original$/))) return json(await saveMediaOriginal(user, toId(a[0]), Number(a[1]), body));
  if ((a = is("GET", /^posts\/(\d+)\/media\/(\d+)\/original$/))) return mediaOriginal(user, toId(a[0]), Number(a[1]));

  if (is("GET", /^challenges$/)) return json(await myChallenges(user, url.searchParams.get("day")));
  if ((a = is("POST", /^challenges\/([\w-]+)$/))) return json(await submitChallenge(user, a[0], body), 201);
  if ((a = is("POST", /^challenges\/([\w-]+)\/video$/))) return json(await challengeVideoUrl(user, a[0], body));

  // Groups
  if (is("GET", /^members$/)) return json(await memberships(user));
  if ((a = is("POST", /^members\/([\w-]+)$/))) return json(await setMembership(user, a[0], true));
  if ((a = is("DELETE", /^members\/([\w-]+)$/))) return json(await setMembership(user, a[0], false));
  if (is("GET", /^groups$/)) return json(await groups.listGroups(user, url.searchParams.get("skill")));
  if (is("POST", /^groups$/)) return json(await groups.createGroup(user, body), 201);
  if ((a = is("GET", /^groups\/(\d+)$/))) return json(await groups.getGroup(user, toId(a[0])));
  if ((a = is("POST", /^groups\/(\d+)$/))) return json(await groups.updateGroup(user, toId(a[0]), body));
  if ((a = is("DELETE", /^groups\/(\d+)$/))) return json(await groups.deleteGroup(user, toId(a[0])));
  if ((a = is("GET", /^groups\/(\d+)\/posts$/))) {
    const id = toId(a[0]);
    await groups.requireMember(user, id);
    return json({ posts: await listPosts(user, { group: id }) });
  }
  if ((a = is("POST", /^groups\/(\d+)\/join$/))) return json(await groups.joinGroup(user, toId(a[0]), body));
  if ((a = is("POST", /^groups\/(\d+)\/leave$/))) return json(await groups.leaveGroup(user, toId(a[0])));
  if ((a = is("POST", /^groups\/(\d+)\/members\/(\d+)$/))) return json(await groups.memberAction(user, toId(a[0]), a[1], body));
  if ((a = is("POST", /^groups\/(\d+)\/invites$/))) return json(await groups.createInvite(user, toId(a[0]), body), 201);
  if ((a = is("DELETE", /^groups\/(\d+)\/invites\/(\d+)$/))) return json(await groups.revokeInvite(user, toId(a[0]), a[1]));
  if ((a = is("POST", /^groups\/(\d+)\/posts\/(\d+)\/(pin|remove)$/))) return json(await groups.moderatePost(user, toId(a[0]), a[1], a[2]));
  if ((a = is("GET", /^invites\/([\w-]+)$/))) return json(await groups.invitePreview(user, a[0]));
  if ((a = is("POST", /^invites\/([\w-]+)$/))) return json(await groups.acceptInvite(user, a[0]));
  throw new HttpError(404, "Not found.");
}

export default handler("communities", route);
