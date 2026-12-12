// File storage facade: the ONLY module the app uses to store and serve uploaded files
// (check-in proof photos today).
//
//   import { storage } from "../lib/storage/index.js";
//
// Which service holds the files is picked by env var, so it can be swapped without
// touching app code:
//
//   STORAGE_PROVIDER   supabase | postgres
//                      default: supabase if SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are set,
//                      else postgres (the old behavior: files inline in the database, for local dev)
//
// Every stored file is recorded with the id of the provider that holds it (e.g.
// habit_checkin.proof_storage), so files written before a switch keep working until
// `npm run storage:migrate` copies them to the current provider.
//
// Fallback: when a remote provider is down (e.g. the Supabase project is paused), new files
// go to Postgres inline instead, and files it holds are served as a "photo unavailable"
// placeholder. Errors with `unavailable: true` (network, timeout, 5xx) trigger it; after one,
// the provider is skipped for OUTAGE_MS so requests don't each wait for a timeout.
// `npm run storage:migrate` moves the fallback files back once the provider is up.
//
// To add a provider (e.g. Cloudflare R2), create lib/storage/<id>.js implementing the
// contract below and register it in PROVIDERS.
//
// ── Provider contract ────────────────────────────────────────────────────────────────
//   id, label
//   configured()                     → bool (env vars present)
//   put(key, bytes, contentType)     → ref: the string to save in the database for this file
//   open(ref)                        → { redirect: url } (short-lived link) or { bytes, contentType }
//   remove(refs)                     delete files; missing files are not an error
// Optional, for files too big to pass through our API (videos; Vercel caps bodies at 4.5 MB):
//   accepts(contentType)             → bool: put() takes this type; if not, the file goes to Postgres
//   acceptsVideo()                   → bool: the browser can upload videos straight to this provider
//   uploadUrl(key)                   → { ref, url }: a short-lived URL the browser PUTs the file to
//   stat(ref)                        → { size, contentType } of a stored file, or null if it's missing
//   setup()                          one-time setup (create the bucket, …); returns a list of log lines
//   health()                         → [{ id, name, status, detail, fix? }] for the admin dashboard
import * as supabase from "./supabase.js";
import * as postgres from "./postgres.js";

const PROVIDERS = { supabase, postgres };

function current() {
  const id = process.env.STORAGE_PROVIDER
    || (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY ? "supabase" : "postgres");
  const p = PROVIDERS[id];
  if (!p) throw new Error(`Unknown STORAGE_PROVIDER "${id}". Options: ${Object.keys(PROVIDERS).join(", ")}.`);
  return p;
}

// The provider that holds an existing file. Rows from before providers existed have no id
// and were stored inline in Postgres.
export function providerFor(id) {
  const p = PROVIDERS[id || "postgres"];
  if (!p) throw new Error(`File is stored with unknown provider "${id}".`);
  return p;
}

const OUTAGE_MS = 60_000;
const downUntil = {}; // provider id → time to try it again

const isDown = (p) => (downUntil[p.id] || 0) > Date.now();
function noteFailure(p, e) {
  if (!e.unavailable) return false;
  downUntil[p.id] = Date.now() + OUTAGE_MS;
  console.error(`storage: ${p.label} unavailable, using fallback: ${e.message}`);
  return true;
}

// Shown in place of a photo whose provider can't be reached.
const PLACEHOLDER = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400" viewBox="0 0 640 400">
<rect width="640" height="400" fill="#3b2f26"/>
<text x="320" y="190" text-anchor="middle" font-family="system-ui,sans-serif" font-size="22" fill="#e8dccb">Photo temporarily unavailable</text>
<text x="320" y="224" text-anchor="middle" font-family="system-ui,sans-serif" font-size="16" fill="#b8a690">Storage is offline. It will be back soon.</text>
</svg>`);

// Saves a file and returns { provider, ref }: save both on the row. With { fallback: false }
// it uses only the active provider and throws if that fails (storage:migrate uses this).
async function put(key, bytes, contentType, { fallback = true } = {}) {
  const p = current();
  if (!(fallback && p !== postgres && isDown(p))) {
    try {
      if (fallback && p.accepts && !(await p.accepts(contentType))) return { provider: postgres.id, ref: await postgres.put(key, bytes, contentType) };
      return { provider: p.id, ref: await p.put(key, bytes, contentType) };
    } catch (e) {
      if (!fallback || p === postgres || !noteFailure(p, e)) throw e;
    }
  }
  return { provider: postgres.id, ref: await postgres.put(key, bytes, contentType) };
}

async function open(providerId, ref) {
  const p = providerFor(providerId);
  if (p === postgres) return p.open(ref);
  if (!isDown(p)) {
    try { return await p.open(ref); } catch (e) { if (!noteFailure(p, e)) throw e; }
  }
  return { bytes: PLACEHOLDER, contentType: "image/svg+xml", temporary: true };
}

// Videos never fall back to Postgres: while this is false, the app takes photos only.
async function acceptsVideo() {
  const p = current();
  if (!p.acceptsVideo || isDown(p)) return false;
  try {
    return await p.acceptsVideo();
  } catch (e) {
    noteFailure(p, e);
    return false;
  }
}

export const storage = {
  acceptsVideo,
  uploadUrl: async (key) => ({ provider: current().id, ...(await current().uploadUrl(key)) }),
  stat: (providerId, ref) => providerFor(providerId).stat(ref),
  get id() { return current().id; },
  get label() { return current().label; },
  configured: () => current().configured(),
  put,
  setup: () => current().setup(),
  health: () => current().health(),
  // Reading and deleting go to whichever provider holds the file.
  open,
  remove: (providerId, refs) => providerFor(providerId).remove(refs),
};
