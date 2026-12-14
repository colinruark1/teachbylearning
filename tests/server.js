// Runs the app for the browser tests, in place of `vercel dev` (which needs a Vercel login):
// migrates the test database, then serves the static files and the api/ functions, applying the
// rewrites in vercel.json. Playwright starts it (playwright.config.js).
import { PORT, BASE_URL } from "./env.js"; // first: it sets the environment the app reads
import { control as stripeControl } from "./fake-stripe.js";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { readFile, readdir } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const MAX_BODY = 4_500_000; // Vercel's request limit
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".png": "image/png", ".ico": "image/x-icon", ".svg": "image/svg+xml",
  ".md": "text/markdown; charset=utf-8",
};

// The second run checks that lib/schema.sql is safe to repeat, as it is on every real migrate.
execFileSync("npm", ["run", "migrate"], { cwd: ROOT, stdio: "inherit" });
execFileSync(process.execPath, ["scripts/migrate.js"], { cwd: ROOT, stdio: "inherit" });

const api = {};
for (const file of await readdir(join(ROOT, "api"))) {
  if (file.endsWith(".js")) api[`/api/${file.slice(0, -3)}`] = (await import(`../api/${file}`)).default;
}

// "/api/me/:path*" → /^\/api\/me\/(.*)$/. Every rewrite has this one form.
const { rewrites } = JSON.parse(await readFile(join(ROOT, "vercel.json"), "utf8"));
const rules = rewrites.map(({ source, destination }) => {
  if (!/^[\w/-]+\/:path\*$/.test(source)) throw new Error(`tests/server.js doesn't support the rewrite "${source}".`);
  return { match: new RegExp(`^${source.replace(":path*", "(.*)")}$`), destination };
});

function rewrite(url) {
  if (api[url.pathname]) return;
  for (const { match, destination } of rules) {
    const m = url.pathname.match(match);
    if (!m) continue;
    const to = new URL(destination, BASE_URL);
    url.pathname = to.pathname;
    for (const [k, v] of to.searchParams) url.searchParams.set(k, v.replace(":path", m[1]));
    return;
  }
}

async function callApi(req, url) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    chunks.push(chunk);
    size += chunk.length;
  }
  if (size > MAX_BODY) return new Response("Request too large", { status: 413 });
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) headers.set(k, String(v));
  const hasBody = !["GET", "HEAD"].includes(req.method);
  return api[url.pathname].fetch(new Request(url, { method: req.method, headers, body: hasBody ? Buffer.concat(chunks) : undefined }));
}

async function staticFile(pathname) {
  const path = normalize(decodeURIComponent(pathname)) + (pathname.endsWith("/") ? "index.html" : "");
  const type = TYPES[extname(path)];
  if (!type || path.split("/").some((part) => part.startsWith("."))) return new Response("Not found", { status: 404 });
  try {
    return new Response(await readFile(join(ROOT, path)), { headers: { "content-type": type } });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, BASE_URL);
    rewrite(url);
    if (url.pathname.startsWith("/__stripe/")) {
      let body = "";
      for await (const chunk of req) body += chunk;
      res.end(await stripeControl(url.pathname.slice("/__stripe/".length), JSON.parse(body)).text());
      return;
    }
    const out = api[url.pathname] ? await callApi(req, url) : await staticFile(url.pathname);
    for (const [k, v] of out.headers) if (k !== "set-cookie") res.setHeader(k, v);
    const cookies = out.headers.getSetCookie();
    if (cookies.length) res.setHeader("set-cookie", cookies);
    res.writeHead(out.status);
    res.end(Buffer.from(await out.arrayBuffer()));
  } catch (e) {
    console.error(e);
    res.writeHead(500).end("Server error");
  }
}).listen(PORT, "localhost", () => console.log(`Test server on ${BASE_URL}`));
