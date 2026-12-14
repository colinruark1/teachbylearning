# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Plain HTML/CSS/vanilla JS: no framework, build step or linter. Tests are in `tests/`. The server is Vercel functions (`api/`, `lib/`, ESM) with Better Auth and Postgres.

- **Repo root**: the landing site, including the real login dialog (only on `index.html`; other pages link to `index.html#login` / `#signup`).
- **`stream-platform/`**: the signed-in app. Its home is `communities.html`. `browse.html` + `app.js` are an unlinked old mockup kept for reuse.

Most files open with a comment explaining their routes, rules and flow; read it before changing one.

## Running

- First time: `npm install`, fill in `.env.local`, then `npm run migrate`.
- `vercel dev` from the repo root. (`python3 -m http.server` serves the static pages, but login and app pages need the API.)
- Env vars are documented in `.env.example` and go in `.env.local`. (Two optional ones are only documented in code: `LANGUAGE_DEMO_EMAILS` in `lib/admin.js`, `PREVIEW_BASE_URL` in `lib/db.js`.) `vercel dev` only reads `.env`, so `.env` is a symlink to it. Two optional ones are only in the code: `LANGUAGE_DEMO_EMAILS` (`lib/admin.js`) and `PREVIEW_BASE_URL` (`lib/db.js`).
- `npm run migrate` creates or updates the tables: Better Auth's, then `lib/schema.sql`.
- File storage: `npm run storage:setup` creates and tests the bucket; `npm run storage:migrate -- --dry-run` counts photos left to move.
- Phone reminders locally: `PHONE_PROVIDER=log` prints messages (verification code `000000`), and `npm run reminders:dev` ticks every minute. Fake a reply with `curl -X POST localhost:3000/api/inbound -H 'x-dev-inbound: 1' -d '{"from":"+1555…","text":"status"}'`.

## Testing

- `npm run check` (seconds): syntax, globals declared twice on a page, `?v=N` versions, literal colors, image sizes. `CHECK_BASE=Community npm run check` also finds changed files whose `N` wasn't raised.
- `npm test`: Playwright against the real app, served by `tests/server.js` with a throwaway Postgres. It ignores `.env.local` and refuses any database that isn't on localhost. Once: `npx playwright install chromium`, and start a database with `docker run -d --name tbl-test -e POSTGRES_PASSWORD=postgres -p 54329:5432 postgres:17` (or set `TEST_DATABASE_URL`).
- `.github/workflows/tests.yml` runs both on every pull request.
- Stripe is faked in memory by `tests/fake-stripe.js`; a new Stripe call needs adding there.
- Import `test` from `tests/fixtures.js`: it stubs outside services and fails on uncaught page errors.
- A new setting must be listed in `.env.example`, because the tests clear the variables named there.

## Deploying (Vercel, from the repo root)

- Deploys don't run migrations. After changing `lib/schema.sql`, run `npm run migrate` against that deploy's `DATABASE_URL`; until then the API answers 503.
- Neon needs its pooled (`-pooler`) connection string.
- Preview deploys ignore `BETTER_AUTH_URL` and use the branch URL. The other env vars must be enabled for Preview too.
- Email reminders need `RESEND_API_KEY` and `EMAIL_FROM`, a sender on a domain verified at resend.com/domains.
- Webhooks: run `npm run messaging:webhook`, `npm run strava:webhook` and `npm run stripe:webhook` once with `BETTER_AUTH_URL` set to the deployed origin, set the values they print, then redeploy.
- Reminders need something to `POST /api/reminders` every 1–5 minutes with `Authorization: Bearer $CRON_SECRET` (cron-job.org or `.github/workflows/reminders.yml`); Vercel Hobby cron is only daily. Onboarding only promises reminders once those calls are arriving (`remindersLive` in `onboarding.js`).
- Vercel serves every repo file publicly, so never commit anything private, even in a `.md`. `vercel` deploys from your machine ignore `.gitignore`, so private untracked files must also be in `.vercelignore`.

## How it fits together

- **API requests**: `vercel.json` rewrites `/api/<name>/<path>` to the single function `api/<name>.js`, which routes on `__path`. Wrap routers in `handler` from `lib/http.js` and throw `HttpError` / `bad()`; the client shows the `message`. A new top-level API with sub-paths needs its own rewrite. Groups and invites have no function of their own: `api/communities.js` routes them to `lib/groups.js`. `api/inbound.js`, `api/reminders.js` and `api/stripe.js` are called by outside services, not the browser, so they skip `handler` and check a signature or secret instead.
- **Sign-in**: `index.html` dialog → `auth-client.js` → `api/auth.js` (Better Auth, configured in `lib/auth.js`) → httpOnly cookie. On app pages, `auth-guard.js` checks the session, sends users without `onboardedAt` to `onboarding.html`, sets `window.currentUser` and fills in the nav. If the check itself fails (network or server error) it shows a "Can't connect" screen instead of sending people to log in. Extra session fields (`isAdmin`, `adminNeeds2fa`, `languageDemo`) come from `customSession` in `lib/auth.js`.
- **Core data flow**: onboarding saves one `habit_commitment` per habit → Today logs a `habit_checkin` with proof (`api/me.js`) → sharing it creates a `community_post` (`api/communities.js`), which is deleted with the check-in. `lib/reminders.js` reads the commitments to decide who to nudge; `lib/bot.js` sends the phone messages and handles replies, and `lib/emails.js` holds the words of each email (`lib/email-layout.js` the design).
- **Email reminders**: opt-in per member, for commitments and for each community's daily challenge (`lib/email-reminders.js`, `email_reminder`). Nothing is sent until the address is confirmed through Better Auth's `emailVerified`. `api/unsubscribe.js` works from a signed link, without logging in.
- **Email subscription**: reminder emails are only sent to members paying the monthly subscription (`lib/email-subscription.js`, `email_subscription`); without `STRIPE_SECRET_KEY` nobody can subscribe. `paidSql()` is the one check. Stripe is the record and the table a copy, always made by re-reading the subscription from Stripe. Canceling must stay one click, and unsubscribing from an email cancels too. Admins set the price on the dashboard; it applies to new subscribers only. Test and live payments are separate rows, since previews share the production database.
- **Communities page**: `communities.js` routes by URL hash and calls into `groups.js` for group and invite pages and `challenge.js` for daily challenges.
- **Daily challenges**: admins write one with timed sections → members run it at `#challenge=<skill>` (progress is kept in localStorage) → submitting creates a `community_post` (`challenge`, `challenge_day`) and a `habit_checkin` (`proof_type` `challenge`) together. The check-in's `habit` is `challenge` when it matches no commitment, so don't assume every check-in's habit is in `HABITS`.

## Conventions

- **Colors**: every color is a token in `stream-platform/palette.css`, loaded first on every page. No literal colors in other CSS or JS; add a token. Per-item colors are set inline as `--hue:N`. The palette chooser (Alt+P) only appears on localhost.
- **Cache busting**: pages load scripts and styles as `file.js?v=N`. When you change one, set the same new `N` on every page that loads it. Find them with `grep -n 'styles.css?v=' *.html stream-platform/*.html`; the landing pages load `styles.css`, `palette.css` and others from `stream-platform/` too.
- **Escaping**: pages render with template literals into `innerHTML`, so wrap all user text in `esc()`.
- **Script globals**: scripts share one global scope. `habits.js`, `communities.js`, `settings.js` and `language.js` each declare `esc`, so never load two of them on the same page. `skills.js` must not declare `$`. `audience.js` declares only `Audience`, and `email-reminders.js` only `EmailReminders`. `groups.js` and `challenge.js` load before `communities.js`.
- **Dates**: a habit day is the user's local calendar date, not UTC. `lib/db.js` returns `DATE` columns as `"YYYY-MM-DD"` strings; don't turn them into JS `Date`s, which can shift the day.
- **No fake data**: no demo users, posts, counts or votes, except on pages limited to demo accounts (see Demos below). `LIVE_STREAMS` stays empty until streaming has a backend.
- **Dates**: days are plain `YYYY-MM-DD` strings in the user's time zone, and `lib/db.js` returns `DATE` columns that way. Don't convert them through `Date` at local midnight, which shifts the day.
- **Schema**: `lib/schema.sql` is re-run in full on every migrate, so each statement must be safe to repeat (`add column if not exists`).
- **New app page**: load `auth-guard.js` first in `<head>`. It's a client-side gate only; protect real data in the API (`requireUser` in `lib/http.js`).
- **New landing page**: copy `growth.html` and add its tab to the nav on all four pages. The `.lfoot` footer is copied into all six public pages (those plus `privacy.html` and `terms.html`); change them together.
- **Notebook look** (landing pages): text sits on the ruled lines. Give new text blocks `data-rule` and a line-height that's a multiple of `--rule` (32px). `data-mark` adds pen marks.
- **Phones** (≤600px): the nav links become a bottom tab bar and the nav's Log out is hidden. Keep inputs at 16px so iOS doesn't zoom.

## Keep in sync

- Community ids and subtopics: `SKILLS` in `stream-platform/skills.js` ↔ `lib/communities.js`. A new `SKILLS` entry opens a community.
- Habit ids and default community: `stream-platform/habits.js` (UI) ↔ `lib/habits.js` (server, bot copy).
- The `better-auth` version in `package.json` ↔ the `auth@` version in its `migrate` script.
- Communities with daily challenges: `challenges: true` in `SKILLS` ↔ `CHALLENGE_NAMES` in `lib/communities.js`.
- Any new column holding a stored file: add it to `lib/storage/kinds.js`.
- New data collection or providers: update `privacy.html`. `.fill-in` spans there and in `terms.html` are details still to fill in.
- `KNOWN_GAPS` in `api/admin.js` lists stand-ins; update it as they get real backends.

## Architecture rules

- **Stripe** calls go through `lib/stripe.js`.
- **Files** go only through `lib/storage`, and **contacting people** only through `lib/messaging`. Each `index.js` documents the provider contract; add a provider as a new file there, not in app code. If storage is down, photos fall back to Postgres until `npm run storage:migrate` moves them.
- **Supabase** is only file storage: a private bucket accessed server-side with the secret key. Better Auth isn't Supabase Auth, so there are no RLS policies.
- **Post visibility**: `visibleSql` in `api/communities.js` is the one check; likes, comments and photos must go through it. Showcases, counts and leaderboards use public posts only.
- **Groups**: invite-only groups must 404 for outsiders. Refer to members by `group_member.id`, never account ids.
- **Strava**: its API agreement limits showing a user's data to others, so return `community_post.strava` only to the post's author.
- **Uploads**: Vercel caps request bodies at 4.5 MB, so photos are downscaled in the browser and clean originals of watermarked photos upload one per request. Only the author may fetch originals. Videos (daily challenges only, 50 MB) go from the browser straight to Supabase by signed URL and need `npm run storage:setup` re-run on buckets made before videos; without Supabase, `storage.acceptsVideo()` is false and the UI offers photos only. Voice recordings (`challengeAudio` in `SKILLS`) are capped at 3 MB so they fit through the API, and work with any storage provider.
- **2FA** is optional for members but required for admins (`ADMIN_EMAILS`, `lib/admin.js`). The "View as" switch only changes the UI; the admin API checks rights itself.
- **Demos** are limited to `LANGUAGE_DEMO_EMAILS`: `auth-guard.js` sends everyone else to Today, and the APIs return 404.
  - **Language** (`language.html`, script in `spanish_practice.md`).
  - **Portfolio** (`portfolio.html?u=maya-okafor`) with an AI summary for employers (`api/portfolio.js`, needs `ANTHROPIC_API_KEY`), and **partner finder** (`partners.html?u=jordan-reyes`). Nothing links to them. Their people are made up, in `demo/`. Follow-through, match scores and nudge outcomes are computed by rules in `portfolio-data.js` and `partners-data.js`, ES modules shared by the pages and the API.
