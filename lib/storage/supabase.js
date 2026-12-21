// Storage provider: Supabase Storage, private bucket, accessed from the server only.
// Implements the contract in lib/storage/index.js.
//
// Env:
//   SUPABASE_URL                https://<project-ref>.supabase.co
//   SUPABASE_SERVICE_ROLE_KEY   a secret key (sb_secret_…) or the legacy service_role key (eyJ…).
//                               Server-only: it bypasses all access rules. Never send it to a browser.
//   SUPABASE_STORAGE_BUCKET     bucket name (default "proof-photos"); `npm run storage:setup` creates it
//
// The app signs in with Better Auth, not Supabase Auth, so Supabase's per-user storage
// policies don't apply. Instead the server checks ownership (api/me.js) and hands out
// short-lived signed links.
export const id = "supabase";
export const label = "Supabase Storage";

const env = (k) => process.env[k] || "";
const base = () => `${env("SUPABASE_URL").replace(/\/+$/, "")}/storage/v1`;
const bucket = () => env("SUPABASE_STORAGE_BUCKET") || "proof-photos";
const key = () => env("SUPABASE_SERVICE_ROLE_KEY");
// Bucket-wide limit. Videos need the room (photos are far smaller, capped in lib/http.js);
// 50 MB is also the most Supabase's free plan allows per file.
const MAX_FILE_BYTES = 50 * 1024 * 1024;
const VIDEO_TYPES = ["video/mp4", "video/quicktime", "video/webm"];
const MIME_TYPES = ["image/jpeg", "audio/webm", "audio/mp4", "audio/mpeg", "audio/wav", ...VIDEO_TYPES];
const SIGNED_URL_TTL_SEC = 3600;
const TIMEOUT_MS = 6000; // a paused or unreachable project shouldn't hang requests

export const configured = () => Boolean(env("SUPABASE_URL") && key());

// New secret keys (sb_secret_…) go only in `apikey`; legacy service_role JWTs also go in
// `Authorization: Bearer` (Supabase docs: "Send publishable and secret keys on the apikey
// header, not on Authorization: Bearer").
const authHeaders = () => ({
  apikey: key(),
  ...(key().startsWith("eyJ") ? { authorization: `Bearer ${key()}` } : {}),
});

const objectPath = (ref) => `${encodeURIComponent(bucket())}/${ref.split("/").map(encodeURIComponent).join("/")}`;

// `unavailable` marks failures where Supabase itself is down (network error, timeout, 5xx,
// or a paused project, which answers 540): lib/storage/index.js falls back to Postgres then.
class SupabaseError extends Error {
  constructor(status, body) {
    super(`Supabase Storage ${status}: ${typeof body === "string" ? body : JSON.stringify(body)}`);
    this.status = status;
    this.body = body;
    this.unavailable = status >= 500;
  }
}

async function call(path, { method = "GET", json, body, headers = {} } = {}) {
  let res;
  try {
    res = await fetch(base() + path, {
      method,
      headers: { ...authHeaders(), ...(json !== undefined ? { "content-type": "application/json" } : {}), ...headers },
      body: json !== undefined ? JSON.stringify(json) : body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    const err = new Error(`Couldn't reach Supabase Storage: ${e.name === "TimeoutError" ? `no answer in ${TIMEOUT_MS / 1000}s` : e.cause?.code || e.message}`);
    err.unavailable = true;
    throw err;
  }
  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) throw new SupabaseError(res.status, data);
  return data;
}

export async function put(ref, bytes, contentType) {
  await call(`/object/${objectPath(ref)}`, {
    method: "POST", body: bytes,
    headers: { "content-type": contentType, "cache-control": "max-age=31536000", "x-upsert": "true" },
  });
  return ref;
}

export async function open(ref) {
  const data = await call(`/object/sign/${objectPath(ref)}`, { method: "POST", json: { expiresIn: SIGNED_URL_TTL_SEC } });
  // The REST API returns a path relative to /storage/v1 (e.g. "/object/sign/…?token=…").
  const signed = data?.signedURL ?? data?.signedUrl;
  if (!signed) throw new Error(`Supabase Storage: unexpected sign response ${JSON.stringify(data)}`);
  return { redirect: /^https?:\/\//.test(signed) ? signed : `${base()}${signed.startsWith("/") ? "" : "/"}${signed}` };
}

// Buckets made before videos and recordings existed only allow JPEGs until `npm run storage:setup`
// is run again.
const allowsAll = (b) => Boolean(b && b.file_size_limit >= MAX_FILE_BYTES && MIME_TYPES.every((t) => b.allowed_mime_types?.includes(t)));
let videoOk = false; // a yes is remembered; a no is checked again
export async function acceptsVideo() {
  if (videoOk || !configured()) return videoOk;
  const b = await getBucket();
  return (videoOk = Boolean(b && b.file_size_limit >= MAX_FILE_BYTES && VIDEO_TYPES.every((t) => b.allowed_mime_types?.includes(t))));
}
const acceptedTypes = new Set(["image/jpeg"]);
export async function accepts(contentType) {
  if (acceptedTypes.has(contentType)) return true;
  const b = await getBucket();
  if (b?.allowed_mime_types?.includes(contentType)) acceptedTypes.add(contentType);
  return acceptedTypes.has(contentType);
}

export async function uploadUrl(ref) {
  const data = await call(`/object/upload/sign/${objectPath(ref)}`, { method: "POST", json: {} });
  if (!data?.url) throw new Error(`Supabase Storage: unexpected upload sign response ${JSON.stringify(data)}`);
  return { ref, url: `${base()}${data.url.startsWith("/") ? "" : "/"}${data.url}` };
}

export async function stat(ref) {
  try {
    const f = await call(`/object/info/${objectPath(ref)}`);
    return { size: Number(f?.size ?? f?.metadata?.size) || 0, contentType: f?.content_type ?? f?.contentType ?? f?.metadata?.mimetype ?? "" };
  } catch (e) {
    if (e instanceof SupabaseError && (e.status === 404 || e.status === 400)) return null;
    throw e;
  }
}

export async function remove(refs) {
  if (!refs.length) return;
  await call(`/object/${encodeURIComponent(bucket())}`, { method: "DELETE", json: { prefixes: refs } });
}

async function getBucket() {
  try {
    return await call(`/bucket/${encodeURIComponent(bucket())}`);
  } catch (e) {
    if (e instanceof SupabaseError && (e.status === 404 || e.status === 400)) return null;
    throw e;
  }
}

// Creates the private bucket if needed, then checks every call the app makes with a test file.
export async function setup() {
  const log = [];
  let b = await getBucket();
  if (!b) {
    await call("/bucket", {
      method: "POST",
      json: { id: bucket(), name: bucket(), public: false, file_size_limit: MAX_FILE_BYTES, allowed_mime_types: MIME_TYPES },
    });
    log.push(`Created private bucket "${bucket()}".`);
    b = await getBucket();
  } else {
    log.push(`Bucket "${bucket()}" already exists.`);
    if (!allowsAll(b)) {
      await call(`/bucket/${encodeURIComponent(bucket())}`, {
        method: "PUT",
        json: { id: bucket(), name: bucket(), public: Boolean(b.public), file_size_limit: MAX_FILE_BYTES, allowed_mime_types: MIME_TYPES },
      });
      log.push("Updated it to accept recordings and videos (up to 50 MB).");
    }
  }
  if (b?.public) log.push(`⚠ Bucket "${bucket()}" is PUBLIC. Make it private in the Supabase dashboard (Storage → bucket settings).`);

  // Round trip: upload → signed link → download → delete.
  const ref = `_setup-check/${Date.now()}.jpg`;
  const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xd9]); // smallest JPEG markers; content doesn't matter
  await put(ref, bytes, "image/jpeg");
  const { redirect } = await open(ref);
  const res = await fetch(redirect);
  if (!res.ok) throw new Error(`Signed link didn't work (${res.status}): ${redirect}`);
  if (Buffer.from(await res.arrayBuffer()).length !== bytes.length) throw new Error("Downloaded file doesn't match the upload.");
  await remove([ref]);
  log.push("Upload, signed link, download and delete all work.");
  return log;
}

export async function health() {
  const name = "Photo storage (Supabase)";
  if (!configured()) {
    return [{ id: "storage", name, status: "missing", detail: "SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is not set.",
      fix: "Copy both from the Supabase dashboard (see CLAUDE.md), then run `npm run storage:setup`." }];
  }
  try {
    const b = await getBucket();
    if (!b) return [{ id: "storage", name, status: "missing", detail: `Bucket "${bucket()}" doesn't exist.`, fix: "Run `npm run storage:setup`." }];
    if (b.public) return [{ id: "storage", name, status: "warn", detail: `Bucket "${bucket()}" is public, so anyone with a file's address can see it.`, fix: "Make it private in Supabase → Storage → bucket settings." }];
    if (!allowsAll(b)) return [{ id: "storage", name, status: "warn", detail: `Private bucket "${bucket()}" is reachable, but it doesn't accept recordings or videos yet, so recordings are kept in Postgres and videos are turned off.`, fix: "Run `npm run storage:setup` again." }];
    return [{ id: "storage", name, status: "ok", detail: `Private bucket "${bucket()}" is reachable.` }];
  } catch (e) {
    if (e.unavailable) {
      return [{ id: "storage", name, status: "warn",
        detail: `Supabase is unreachable (${e.status === 540 ? "the project is paused" : e.message}). New photos are being saved in Postgres instead; photos already in Supabase show a placeholder until it's back.`,
        fix: "Restore the project in the Supabase dashboard, then run `npm run storage:migrate` to move the fallback photos into Supabase." }];
    }
    const detail = e.status === 401 || e.status === 403 ? "Supabase rejected SUPABASE_SERVICE_ROLE_KEY." : `Supabase Storage error: ${e.message}`;
    return [{ id: "storage", name, status: "missing", detail, fix: "Check SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY." }];
  }
}
