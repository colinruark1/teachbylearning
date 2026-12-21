// Shared helpers for the JSON API functions in api/ (me.js, admin.js).
import { auth } from "./auth.js";

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export const bad = (msg) => { throw new HttpError(400, msg); };

export const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { "content-type": "application/json", "cache-control": "no-store" },
});

export const str = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");

// A positive integer id from a URL or body, else 404 (so bad ids look like missing ones).
export const toId = (raw) => {
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id < 1) throw new HttpError(404, "Not found.");
  return id;
};

// Photo uploads arrive as JPEG data URLs (the browser downscales them to 1280px first, see
// stream-platform/media.js), so real photos are far below this.
export const MAX_PHOTO_BYTES = 1_800_000;
export function jpegFromDataUrl(data, missing = "Attach a photo.") {
  const m = (typeof data === "string" ? data : "").match(/^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/);
  if (!m) bad(missing);
  const bytes = Buffer.from(m[1], "base64");
  if (bytes.length > MAX_PHOTO_BYTES) bad("That photo is too large.");
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) bad("That file isn't a JPEG photo.");
  return bytes;
}

// Recorded or uploaded audio data URL → { bytes, type, ext }.
const AUDIO_FORMATS = {
  webm: { ext: "webm", valid: (b) => b.subarray(0, 4).toString("hex") === "1a45dfa3" },
  mp4: { ext: "m4a", valid: (b) => b.subarray(4, 8).toString() === "ftyp" },
  mpeg: { ext: "mp3", valid: (b) => b.subarray(0, 3).toString() === "ID3" || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) },
  wav: { ext: "wav", valid: (b) => b.subarray(0, 4).toString() === "RIFF" && b.subarray(8, 12).toString() === "WAVE" },
};
export const MAX_AUDIO_BYTES = 3_000_000;
export function audioFromDataUrl(data) {
  const m = (typeof data === "string" ? data : "").match(/^data:audio\/(webm|mp4|mpeg|wav)(?:;[^,]*)?;base64,([A-Za-z0-9+/=]+)$/);
  if (!m) bad("That audio file isn't in a format we can save.");
  const bytes = Buffer.from(m[2], "base64");
  if (bytes.length > MAX_AUDIO_BYTES) bad("That audio file is too large.");
  const { ext, valid } = AUDIO_FORMATS[m[1]];
  if (!valid(bytes)) bad("That audio file isn't in a format we can save.");
  return { bytes, type: `audio/${m[1]}`, ext };
}

// The signed-in user. Two-factor is optional (turned on in Settings); admin rights still need it
// (lib/admin.js). user.isAdmin comes from lib/auth.js (customSession).
export async function requireUser(request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session?.user) throw new HttpError(401, "Sign in first.");
  return session.user;
}

// Serves a file from lib/storage's open(): a redirect to a short-lived signed link, or the bytes.
// Pass the request for audio and video: Safari only plays them from servers that answer Range.
export function fileResponse(file, request) {
  if (file.redirect) {
    // Signed links last an hour; let the browser reuse this redirect for a few minutes.
    return new Response(null, { status: 302, headers: { location: file.redirect, "cache-control": "private, max-age=300" } });
  }
  const range = !file.temporary && request?.headers.get("range")?.match(/^bytes=(\d*)-(\d*)$/);
  if (range && (range[1] || range[2])) {
    const size = file.bytes.length;
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start > end) return new Response(null, { status: 416, headers: { "content-range": `bytes */${size}` } });
    return new Response(file.bytes.subarray(start, end + 1), {
      status: 206,
      headers: {
        "content-type": file.contentType, "content-range": `bytes ${start}-${end}/${size}`, "accept-ranges": "bytes",
        "cache-control": "private, max-age=31536000, immutable",
      },
    });
  }
  // A placeholder (storage offline) mustn't be cached in place of the real photo.
  return new Response(file.bytes, {
    headers: { "content-type": file.contentType, "cache-control": file.temporary ? "no-store" : "private, max-age=31536000, immutable" },
  });
}

// Body for POST requests: {} when empty, 400 on bad JSON.
export async function readBody(request) {
  if (request.method !== "POST") return undefined;
  const text = await request.text();
  try { return text ? JSON.parse(text) : {}; } catch { bad("Invalid JSON."); }
}

// Wraps a router as a Vercel web handler. vercel.json rewrites /api/<name>/<path> to
// /api/<name>?__path=<path>; the router gets that <path>.
export const handler = (name, route) => ({
  async fetch(request) {
    const url = new URL(request.url);
    const path = (url.searchParams.get("__path") ?? url.pathname.replace(new RegExp(`^/api/${name}/?`), ""))
      .replace(/^\/+|\/+$/g, "");
    try {
      return await route(request, path);
    } catch (e) {
      if (e instanceof HttpError) return json({ message: e.message }, e.status);
      // Postgres "undefined table/column": the deploy is newer than the database schema.
      if (e.code === "42P01" || e.code === "42703") {
        console.error(e);
        return json({ message: "The database needs updating for this version of the app. Run `npm run migrate` against this deploy's DATABASE_URL." }, 503);
      }
      console.error(e);
      return json({ message: "Something went wrong. Try again." }, 500);
    }
  },
});
