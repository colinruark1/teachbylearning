-- App tables (Better Auth owns "user", "session", etc.). Applied by `npm run migrate`
-- (scripts/migrate.js). Every statement must be safe to re-run.

-- One commitment per habit per user, e.g. "Every day, I will go to the gym at 8:00 AM."
create table if not exists habit_commitment (
  id                bigserial primary key,
  user_id           text not null references "user"(id) on delete cascade,
  habit             text not null,                 -- gym | poetry | art | reading | leetcode
  statement         text not null,                 -- the user's own words
  days              smallint[] not null,           -- 0 = Sunday … 6 = Saturday
  time_local        time not null,                 -- when they committed to start
  timezone          text not null,                 -- IANA zone, e.g. America/New_York
  remind_before_min smallint not null default 30,
  active            boolean not null default true,
  last_reminded_on  date,                          -- local date of the last reminder sent
  last_followup_on  date,                          -- local date of the last follow-up sent
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (user_id, habit)
);

-- A logged session: proof, the details of what they did, and their thoughts.
create table if not exists habit_checkin (
  id          bigserial primary key,
  user_id     text not null references "user"(id) on delete cascade,
  habit       text not null,
  day         date not null,                       -- the user's local date
  proof_type  text not null,                       -- photo | link | text | challenge (see community_post.challenge)
  proof       text not null,                       -- JPEG data URL, URL, or text
  details     jsonb not null default '{}',         -- habit-specific: book title, problem, …
  reflection  text not null default '',
  created_at  timestamptz not null default now()
);
create index if not exists habit_checkin_user_day on habit_checkin (user_id, day desc);
-- Where a photo proof's file lives (a lib/storage provider id, e.g. "supabase"); `proof` then
-- holds that provider's ref. Null on old rows = stored inline in `proof` as a data URL.
alter table habit_checkin add column if not exists proof_storage text;
-- Handwriting transcribed in the browser from a photo proof (stream-platform/ocr.js).
-- Null = not attempted; '' = the photo had no clearly defined lines ("No strong OCR").
alter table habit_checkin add column if not exists proof_transcript text;
-- The clean original of a watermarked proof photo (stream-platform/media.js Watermark), kept so
-- the watermark can be undone or redone. Same storage scheme as proof/proof_storage. Only the
-- owner can fetch it. Null when the photo wasn't watermarked.
alter table habit_checkin add column if not exists proof_original text;
alter table habit_checkin add column if not exists proof_original_storage text;
-- Community (a SKILLS id in stream-platform/skills.js) the user shares check-ins to.
-- 'none' = keep private; null = never chosen, so the habit's default community applies.
alter table habit_commitment add column if not exists community text;

-- Community posts. `skill` is a community id (SKILLS in stream-platform/skills.js, mirrored
-- in lib/communities.js); who can see each one is `visibility` plus group_post (below).
-- Posts shared from a check-in keep checkin_id (one post per check-in) and show its proof
-- photo; deleting the check-in deletes the post.
create table if not exists community_post (
  id          bigserial primary key,
  user_id     text not null references "user"(id) on delete cascade,
  skill       text not null,
  sub         text not null,                       -- subtopic, e.g. Creative Writing
  kind        text not null default 'progress',    -- progress | thread (a discussion, with a title)
  body        text not null default '',
  minutes     smallint,
  checkin_id  bigint unique references habit_checkin(id) on delete cascade,
  created_at  timestamptz not null default now()
);
create index if not exists community_post_skill_created on community_post (skill, created_at desc);
create index if not exists community_post_created on community_post (created_at desc);

create table if not exists community_like (
  post_id     bigint not null references community_post(id) on delete cascade,
  user_id     text not null references "user"(id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (post_id, user_id)
);

create table if not exists community_comment (
  id          bigserial primary key,
  post_id     bigint not null references community_post(id) on delete cascade,
  user_id     text not null references "user"(id) on delete cascade,
  body        text not null,
  created_at  timestamptz not null default now()
);
create index if not exists community_comment_post on community_comment (post_id, created_at);

-- Who can see a post (api/communities.js, canSee/visibleSql):
--   public   in the community's feeds for every signed-in member
--   unlisted kept out of feeds; anyone signed in with the link (#post=<id>) can see it
--   private  only the author
-- On top of that, members of every group the post is in (group_post) can see it.
alter table community_post add column if not exists visibility text not null default 'public';
alter table community_post add column if not exists habit_notes text;
alter table community_post add column if not exists post_batch uuid;
create index if not exists community_post_author_batch
  on community_post (user_id, post_batch) where post_batch is not null;
alter table community_post add column if not exists title text;        -- discussions (kind = 'thread')
-- A Strava activity attached by the author. Strava's API agreement only lets us show a user's
-- Strava data to that user, so the API returns it to the author alone.
alter table community_post add column if not exists strava jsonb;

-- Photos uploaded with a post written on the Communities page (check-in posts use the
-- check-in's proof photo instead). `storage` is the lib/storage provider id, `ref` its file ref.
create table if not exists community_post_media (
  post_id     bigint not null references community_post(id) on delete cascade,
  position    smallint not null,
  storage     text not null,
  ref         text not null,
  primary key (post_id, position)
);
-- The clean original of a watermarked photo, for undoing or redoing the watermark. Only the
-- post's author can fetch it. Null when the photo wasn't watermarked (or its upload failed).
alter table community_post_media add column if not exists original_storage text;
alter table community_post_media add column if not exists original_ref text;

-- Community membership: who has joined which community (skill). Joining doesn't change what
-- anyone can see (public posts reach every signed-in member either way); it marks the
-- communities you follow and gives each community a member count.
create table if not exists community_member (
  user_id     text not null references "user"(id) on delete cascade,
  skill       text not null,
  created_at  timestamptz not null default now(),
  primary key (user_id, skill)
);
create index if not exists community_member_skill on community_member (skill);

-- Groups inside a community (skill), for sharing with a few people instead of everyone.
--   access   open      listed in the community; anyone can join
--            approval  listed; people ask to join and an admin approves them
--            invite    hidden; joined only through an invite link
--   posting  members | admins: who can post to the group
create table if not exists community_group (
  id            bigserial primary key,
  skill         text not null,
  name          text not null,
  description   text not null default '',
  rules         text not null default '',
  announcement  text not null default '',          -- shown above the group's feed
  access        text not null default 'approval',
  posting       text not null default 'members',
  created_by    text references "user"(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists community_group_skill on community_group (skill, created_at desc);

-- role: owner (exactly one) | admin | member. status: active | pending (asked to join) | banned.
-- `id` is what the UI uses to refer to a member, so account ids never reach other members.
create table if not exists group_member (
  id          bigserial unique,
  group_id    bigint not null references community_group(id) on delete cascade,
  user_id     text not null references "user"(id) on delete cascade,
  role        text not null default 'member',
  status      text not null default 'active',
  message     text not null default '',            -- note sent with a join request
  invite_id   bigint,                              -- the invite link they joined with, if any
  created_at  timestamptz not null default now(),  -- when they joined or asked to
  primary key (group_id, user_id)
);
create index if not exists group_member_user on group_member (user_id);

-- Invite links (communities.html#invite=<code>). Joining by link skips approval.
create table if not exists group_invite (
  id          bigserial primary key,
  group_id    bigint not null references community_group(id) on delete cascade,
  code        text not null unique,
  label       text not null default '',
  created_by  text references "user"(id) on delete set null,
  max_uses    integer,                             -- null = no limit
  uses        integer not null default 0,
  expires_at  timestamptz,                         -- null = never
  revoked_at  timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists group_invite_group on group_invite (group_id, created_at desc);

-- Which groups a post is in. Admins can pin a post, or take it out of their group.
create table if not exists group_post (
  group_id    bigint not null references community_group(id) on delete cascade,
  post_id     bigint not null references community_post(id) on delete cascade,
  pinned_at   timestamptz,
  created_at  timestamptz not null default now(),
  primary key (group_id, post_id)
);
create index if not exists group_post_post on group_post (post_id);
create index if not exists group_post_group on group_post (group_id, created_at desc);

-- WhatsApp number that reminders go to (via Bird). Reminders go out only while verified_at
-- is set; PAUSE/STOP clear it. Codes are sent and checked by Bird Verify.
create table if not exists phone_link (
  user_id         text primary key references "user"(id) on delete cascade,
  phone           text not null,                   -- E.164, e.g. +15551234567
  verified_at     timestamptz,
  code_sent_at    timestamptz,
  verify_pending  boolean not null default false,  -- a code was sent and not yet confirmed
  last_inbound_at timestamptz                      -- their last message to us; opens WhatsApp's 24 h window
);
-- Columns from the earlier SMS version (codes were checked here, not by Bird Verify).
alter table phone_link add column if not exists verify_pending boolean not null default false;
alter table phone_link add column if not exists last_inbound_at timestamptz;
alter table phone_link drop column if exists code_hash;
alter table phone_link drop column if exists code_attempts;
-- One account per verified number (inbound messages are matched by number).
create unique index if not exists phone_link_verified_phone on phone_link (phone) where verified_at is not null;

-- Webhooks are delivered at least once; remember ids so a retry isn't handled twice.
create table if not exists webhook_event (
  id          text primary key,
  received_at timestamptz not null default now()
);

-- Replaced by phone_link (reminders moved off Telegram).
drop table if exists telegram_link;

-- Last time each background piece ran (see lib/heartbeat.js), shown on the admin dashboard:
-- reminders_tick, whatsapp_webhook, whatsapp_send, whatsapp_send_error, ….
create table if not exists app_heartbeat (
  key    text primary key,
  at     timestamptz not null,
  detail jsonb not null default '{}'
);

-- Strava connection (lib/strava.js). Tokens are AES-GCM encrypted with a key derived from
-- BETTER_AUTH_SECRET. One app account per Strava athlete (webhooks arrive by athlete id).
create table if not exists strava_link (
  user_id       text primary key references "user"(id) on delete cascade,
  athlete_id    bigint not null unique,
  athlete_name  text,
  scope         text,                              -- what the athlete granted, e.g. read,activity:read_all
  access_token  text not null,
  refresh_token text not null,
  expires_at    timestamptz not null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- Daily challenges (lib/challenges.js): one per community (skill) per calendar day, written by
-- admins. Members see the one for their local date on the community's page.
create table if not exists daily_challenge (
  skill       text not null,
  day         date not null,
  title       text not null,                       -- the challenge itself
  body        text not null default '',            -- optional details
  updated_by  text references "user"(id) on delete set null,
  updated_at  timestamptz not null default now(),
  primary key (skill, day)
);
-- The challenge's timed sections, in order: [{ "text": "…", "minutes": 10 }]. Empty on challenges
-- written before sections existed; those run as one 10-minute section (lib/challenges.js).
alter table daily_challenge add column if not exists steps jsonb not null default '[]';

-- The post's (skill, challenge_day) identifies the daily challenge. The challenge JSON also
-- keeps the prompt and timed sections so edits or deletion do not change an existing response.
-- Notes go only to the author when shareNotes is false. Each response also adds a check-in
-- (habit credit) with proof_type 'challenge': its habit is the commitment it counts toward, or
-- 'challenge' when it only counts toward the streak.
alter table community_post add column if not exists challenge_day date;
alter table community_post add column if not exists challenge jsonb;
update community_post p
   set challenge = p.challenge || jsonb_build_object('details', c.body, 'steps', c.steps)
  from daily_challenge c
 where p.skill = c.skill and p.challenge_day = c.day
   and p.challenge is not null and not (p.challenge ? 'details');
create unique index if not exists community_post_challenge
  on community_post (user_id, skill, challenge_day) where challenge_day is not null;

-- photo | video | audio. Audio is sent through our API like photos. Challenge videos
-- are uploaded by the browser straight to file
-- storage; a file belongs to one post.
alter table community_post_media add column if not exists kind text not null default 'photo';
create unique index if not exists community_post_media_video on community_post_media (ref) where kind = 'video';


-- Email reminders (lib/email-reminders.js), all off until the member turns them on. They go to the
-- account's address, and only once "user"."emailVerified" is true.
create table if not exists email_reminder (
  user_id           text primary key references "user"(id) on delete cascade,
  commitments       boolean not null default false,        -- reminders and follow-ups for their commitments
  challenges        text[] not null default '{}',          -- communities whose daily challenge they want emailed
  challenge_time    time not null default '09:00',         -- when, in `timezone`
  timezone          text not null,                         -- IANA zone, e.g. America/New_York
  last_challenge_on date,                                  -- local date of the last challenge email
  confirm_sent_at   timestamptz,                           -- when the last confirmation link went out
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

-- Settings admins change on the dashboard, e.g. email_reminders_cents (lib/email-subscription.js).
create table if not exists app_setting (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now()
);

-- The monthly subscription that email reminders need (lib/email-subscription.js). A copy of what
-- Stripe holds, refreshed by its webhook. Test and live payments are kept apart, because preview
-- deploys (test key) can share this database with production (live key).
create table if not exists email_subscription (
  user_id             text not null references "user"(id) on delete cascade,
  livemode            boolean not null,
  customer_id         text,
  subscription_id     text,
  status              text,                     -- Stripe's: active, past_due, canceled, …; null until they first pay
  cents               integer,                  -- what they pay each month, which a later price change doesn't touch
  period_end          timestamptz,              -- paid up to here
  ending              boolean not null default false, -- canceled: stops at period_end instead of renewing
  cancel_requested_at timestamptz,              -- they canceled, but Stripe hasn't confirmed it yet
  checkout_id         text,                     -- their last Stripe Checkout session
  started_at          timestamptz,
  checked_at          timestamptz,              -- when lib/reminders.js last re-read it from Stripe
  updated_at          timestamptz not null default now(),
  primary key (user_id, livemode)
);
