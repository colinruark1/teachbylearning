// Fast checks that need no browser or database. `npm run check`.
//
//   syntax    every script parses, and the scripts each page loads together don't declare the
//             same global twice (they share one scope)
//   versions  every page loads an asset with the same ?v=N; the N is new if the asset changed
//             since $CHECK_BASE (a git ref, set in CI)
//   colors    literal colors only in stream-platform/palette.css
//   images    no image over MAX_IMAGE
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { posix } from "node:path";
import { Script } from "node:vm";

const MAX_IMAGE = 200_000;
const PALETTE = "stream-platform/palette.css";

const problems = [];
const problem = (file, msg) => problems.push(`${file}: ${msg}`);
const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 1e8, stdio: ["ignore", "pipe", "pipe"] });
const read = (file) => readFileSync(file, "utf8");

// Tracked and new files, minus deleted and ignored ones.
const files = git("ls-files", "-z", "--cached", "--others", "--exclude-standard").split("\0").filter((f) => f && existsSync(f));
const pages = files.filter((f) => f.endsWith(".html"));

// Local scripts, styles and images a page loads: [{ file, v, script }]. `script` means a classic
// script: modules have their own scope, so they're checked like server files.
const assetsOf = (page, html) => [...html.matchAll(/<(script|link|img)\b[^>]*?\s(?:src|href)="(?!https?:|data:)([^"?#]+)(?:\?v=(\d+))?"/g)]
  .map(([all, tag, path, v]) => ({ file: posix.normalize(posix.join(posix.dirname(page), path)), v, script: tag === "script" && !all.includes('type="module"') }));

/* ---------- Syntax ---------- */

const pageScripts = new Set(pages.flatMap((p) => assetsOf(p, read(p)).filter((a) => a.script).map((a) => a.file)));
const parse = (name, code) => {
  try { new Script(code, { filename: name }); } catch (e) { problem(name, `${e.message}\n    ${e.stack.split("\n")[0]}`); return false; }
  return true;
};
const broken = new Set();
for (const file of files.filter((f) => f.endsWith(".js"))) {
  if (pageScripts.has(file)) {
    if (!parse(file, read(file))) broken.add(file);
  } else {
    try { execFileSync(process.execPath, ["--check", file], { stdio: "pipe" }); } catch (e) { problem(file, String(e.stderr).trim()); }
  }
}
for (const page of pages) {
  const scripts = assetsOf(page, read(page)).filter((a) => a.script && existsSync(a.file) && !broken.has(a.file));
  parse(page, scripts.map((a) => read(a.file)).join("\n;\n"));
}

/* ---------- Versions ---------- */

const versions = new Map(); // asset → Map(version → pages)
for (const page of pages) {
  for (const { file, v } of assetsOf(page, read(page))) {
    if (!existsSync(file)) problem(page, `loads ${file}, which doesn't exist`);
    if (!/\.(js|css)$/.test(file)) continue;
    if (!v) { problem(page, `loads ${file} without ?v=N`); continue; }
    if (!versions.has(file)) versions.set(file, new Map());
    const byVersion = versions.get(file);
    byVersion.set(v, [...(byVersion.get(v) || []), page]);
  }
}
for (const [file, byVersion] of versions) {
  if (byVersion.size > 1) {
    problem(file, `pages load different versions: ${[...byVersion].map(([v, on]) => `v=${v} (${on.join(", ")})`).join("; ")}`);
  }
}

if (process.env.CHECK_BASE) {
  const base = git("merge-base", process.env.CHECK_BASE, "HEAD").trim();
  const before = new Map(); // asset → highest version any page loaded at the base
  for (const page of git("ls-tree", "-r", "--name-only", base).split("\n").filter((f) => f.endsWith(".html"))) {
    for (const { file, v } of assetsOf(page, git("show", `${base}:${page}`))) {
      if (v) before.set(file, Math.max(before.get(file) || 0, Number(v)));
    }
  }
  for (const file of git("diff", "--name-only", "--diff-filter=M", base).split("\n")) {
    const now = versions.get(file);
    if (now && before.has(file) && Math.min(...[...now.keys()].map(Number)) <= before.get(file)) {
      problem(file, `changed, but pages still load ?v=${before.get(file)}. Raise it on every page that loads it.`);
    }
  }
}

/* ---------- Colors ---------- */

// Hex, or a color function given numbers. rgb(var(--shadow-rgb) / .1) and hsl(var(--hue), …) are fine.
const COLOR = /#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})\b(?![\w-])|\b(?:rgb|hsl)a?\(\s*[\d.]/i;
// Names only count as the value of a color property, since "white" and "red" are also words.
const NAMED = /(?:^|[\s;{])(?:color|background|background-color|border(?:-[a-z]+)?|fill|stroke|outline|box-shadow):[^;]*(?<![\w-])(?:white|black|red|green|blue|gr[ae]y|orange|yellow|purple)\b(?!-)/i;
for (const file of new Set([...versions.keys(), ...pages])) {
  if (file === PALETTE || !existsSync(file)) continue;
  read(file).split("\n").forEach((line, i) => {
    const hit = line.match(COLOR) || (file.endsWith(".css") && line.match(NAMED));
    if (hit) problem(`${file}:${i + 1}`, `literal color "${hit[0].trim()}". Use a token from ${PALETTE}.`);
  });
}

/* ---------- Images ---------- */

for (const file of files.filter((f) => /\.(png|jpe?g|gif|webp|avif|svg|ico)$/i.test(f))) {
  const { size } = statSync(file);
  if (size > MAX_IMAGE) problem(file, `${Math.round(size / 1000)} KB. Compress it to under ${MAX_IMAGE / 1000} KB.`);
}

if (problems.length) {
  console.error(problems.map((p) => `✗ ${p}`).join("\n"));
  console.error(`\n${problems.length} problem${problems.length === 1 ? "" : "s"}.`);
  process.exit(1);
}
console.log(`✓ ${files.length} files checked`);
