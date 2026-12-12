# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Plain HTML/CSS/vanilla JS: no framework, build step, tests or linter. The server is Vercel functions (`api/`, `lib/`, ESM) with Better Auth and Postgres.

- **Repo root**: the landing site, including the real login dialog (only on `index.html`; other pages link to `index.html#login` / `#signup`).
- **`stream-platform/`**: the signed-in app. Its home is `communities.html`. `browse.html` + `app.js` are an unlinked old mockup kept for reuse.

Most files open with a comment explaining their routes, rules and flow; read it before changing one.

## Running

- `vercel dev` from the repo root. (`python3 -m http.server` serves the static pages, but login and app pages need the API.)
- Env vars are documented in `.env.example` and go in `.env.local`. `vercel dev` only reads `.env`, so `.env` is a symlink to it.
- `npm run migrate` creates or updates the tables: Better Auth's, then `lib/schema.sql`.
- File storage: `npm run storage:setup` creates and tests the bucket; `npm run storage:migrate -- --dry-run` counts photos left to move.
- Phone reminders locally: `PHONE_PROVIDER=log` prints messages (verification code `000000`), and `npm run reminders:dev` ticks every minute. Fake a reply with `curl -X POST localhost:3000/api/inbound -H 'x-dev-inbound: 1' -d '{"from":"+1555…","text":"status"}'`.

## Deploying (Vercel, from the repo root)

- Deploys don't run migrations. After changing `lib/schema.sql`, run `npm run migrate` against that deploy's `DATABASE_URL`; until then the API answers 503.
- Neon needs its pooled (`-pooler`) connection string.
- Preview deploys ignore `BETTER_AUTH_URL` and use the branch URL. The other env vars must be enabled for Preview too.
- Webhooks: run `npm run messaging:webhook` and `npm run strava:webhook` once with `BETTER_AUTH_URL` set to the deployed origin, set the values they print, then redeploy.
- Reminders need something to `POST /api/reminders` every 1–5 minutes with `Authorization: Bearer $CRON_SECRET` (cron-job.org or `.github/workflows/reminders.yml`); Vercel Hobby cron is only daily. They aren't live yet, and onboarding says so (`previewText` in `onboarding.js`).
- Vercel serves every repo file publicly, so never commit anything private, even in a `.md`.

## How it fits together

- **API requests**: `vercel.json` rewrites `/api/<name>/<path>` to the single function `api/<name>.js`, which routes on `__path`. Wrap routers in `handler` from `lib/http.js` and throw `HttpError` / `bad()`; the client shows the `message`. A new top-level API needs its own rewrite.
- **Sign-in**: `index.html` dialog → `auth-client.js` → `api/auth.js` (Better Auth, configured in `lib/auth.js`) → httpOnly cookie. On app pages, `auth-guard.js` checks the session, sends users without `onboardedAt` to `onboarding.html`, sets `window.currentUser` and fills in the nav. Extra session fields (`isAdmin`, `languageDemo`) come from `customSession` in `lib/auth.js`.
- **Core data flow**: onboarding saves one `habit_commitment` per habit → Today logs a `habit_checkin` with proof (`api/me.js`) → sharing it creates a `community_post` (`api/communities.js`), which is deleted with the check-in. `lib/reminders.js` reads the commitments to decide who to nudge, and `lib/bot.js` sends the messages and handles replies.
- **Communities page**: `communities.js` routes by URL hash and calls into `groups.js` for group and invite pages.

## Conventions

- **Colors**: every color is a token in `stream-platform/palette.css`, loaded first on every page. No literal colors in other CSS or JS; add a token. Per-item colors are set inline as `--hue:N`. The palette chooser (Alt+P) only appears on localhost.
- **Cache busting**: pages load scripts and styles as `file.js?v=N`. When you change one, bump `N` on every page that loads it.
- **Escaping**: pages render with template literals into `innerHTML`, so wrap all user text in `esc()`.
- **Script globals**: scripts share one global scope. `habits.js` and `communities.js` both declare `esc`, so never load them on the same page. `skills.js` must not declare `$`. `audience.js` declares only `Audience`. `groups.js` loads before `communities.js`.
- **No fake data**: no demo users, posts, counts or votes. `LIVE_STREAMS` stays empty until streaming has a backend.
- **Schema**: `lib/schema.sql` is re-run in full on every migrate, so each statement must be safe to repeat (`add column if not exists`).
- **New app page**: load `auth-guard.js` first in `<head>`. It's a client-side gate only; protect real data in the API (`requireUser` in `lib/http.js`).
- **New landing page**: copy `growth.html` and add its tab to the nav on all four pages. The `.lfoot` footer is copied into all six public pages (those plus `privacy.html` and `terms.html`); change them together.
- **Notebook look** (landing pages): text sits on the ruled lines. Give new text blocks `data-rule` and a line-height that's a multiple of `--rule` (32px). `data-mark` adds pen marks.
- **Phones** (≤600px): the nav links become a bottom tab bar and the nav's Log out is hidden. Keep inputs at 16px so iOS doesn't zoom.

## Keep in sync

- Community ids and subtopics: `SKILLS` in `stream-platform/skills.js` ↔ `lib/communities.js`. A new `SKILLS` entry opens a community.
- Habit ids and default community: `stream-platform/habits.js` (UI) ↔ `lib/habits.js` (server, bot copy).
- The `better-auth` version in `package.json` ↔ the `auth@` version in its `migrate` script.
- Communities with daily challenges: `challenges: true` in `SKILLS` ↔ `CHALLENGE_COMMUNITIES` in `lib/challenges.js`.
- Any new column holding a stored file: add it to `lib/storage/kinds.js`.
- New data collection or providers: update `privacy.html`. `.fill-in` spans there and in `terms.html` are details still to fill in.
- `KNOWN_GAPS` in `api/admin.js` lists stand-ins; update it as they get real backends.

## Architecture rules

- **Files** go only through `lib/storage`, and **contacting people** only through `lib/messaging`. Each `index.js` documents the provider contract; add a provider as a new file there, not in app code. If storage is down, photos fall back to Postgres until `npm run storage:migrate` moves them.
- **Supabase** is only file storage: a private bucket accessed server-side with the secret key. Better Auth isn't Supabase Auth, so there are no RLS policies.
- **Post visibility**: `visibleSql` in `api/communities.js` is the one check; likes, comments and photos must go through it. Showcases, counts and leaderboards use public posts only.
- **Groups**: invite-only groups must 404 for outsiders. Refer to members by `group_member.id`, never account ids.
- **Strava**: its API agreement limits showing a user's data to others, so return `community_post.strava` only to the post's author.
- **Uploads**: Vercel caps request bodies at 4.5 MB, so photos are downscaled in the browser and clean originals of watermarked photos upload one per request. Only the author may fetch originals. Videos aren't stored.
- **2FA** is optional for members but required for admins (`ADMIN_EMAILS`, `lib/admin.js`). The "View as" switch only changes the UI; the admin API checks rights itself.
- **Language demo** (`language.html`, script in `spanish_practice.md`) is limited to `LANGUAGE_DEMO_EMAILS`; the API returns 404 to everyone else.
