// Copies photos stored by any other provider (including old check-in photos stored inline in
// Postgres) to the active storage provider, then updates each row. Covers every stored photo:
// check-in proof photos, photos on community posts, the clean originals of watermarked
// ones, and voice recordings (lib/storage/kinds.js). Safe to re-run: files already on the active provider are skipped. Old
// files are removed after each one is moved.
//
//   npm run storage:migrate            (add -- --dry-run to only count)
try { process.loadEnvFile(".env.local"); } catch { /* use the existing environment */ }
const { storage } = await import("../lib/storage/index.js");
const { pool } = await import("../lib/db.js");
const { KINDS } = await import("../lib/storage/kinds.js");

const dryRun = process.argv.includes("--dry-run");
const target = storage.id;

try {
  let total = 0;
  for (const k of KINDS) {
    const { rows: [{ n }] } = await pool.query(`select count(*)::int as n from ${k.table} where ${k.pending}`, [target]);
    if (n) console.log(`${n} ${k.label} to move to ${storage.label}.`);
    total += n;
  }
  if (!total) console.log(`Nothing to move: every photo is on ${storage.label}.`);
  if (dryRun || !total) process.exit(0);

  let moved = 0, failed = 0;
  for (const k of KINDS) {
    for (;;) {
      const { rows } = await pool.query(
        `select ${k.key.join(", ")}, ${k.owner} as owner, ${k.ref} as ref, ${k.storage} as storage
         from ${k.table} where ${k.pending} order by ${k.key.join(", ")} limit 20`, [target]);
      if (!rows.length) break;
      for (const r of rows) {
        const id = k.key.map((c) => r[c]).join("-");
        try {
          const file = await storage.open(r.storage, r.ref);
          if (file.temporary) throw new Error(`${r.storage} is unreachable; try again when it's back.`);
          const res = file.bytes ? null : await fetch(file.redirect);
          const bytes = file.bytes ?? Buffer.from(await res.arrayBuffer());
          const type = k.audio ? file.contentType ?? res.headers.get("content-type") : "image/jpeg";
          const ext = { "image/jpeg": "jpg", "audio/webm": "webm", "audio/mp4": "m4a" }[type];
          if (!ext) throw new Error(`Unexpected file type ${type}.`);
          const { ref } = await storage.put(`${k.folder}/${r.owner}/migrated-${k.folder}-${id}.${ext}`, bytes, type, { fallback: false });
          await pool.query(
            `update ${k.table} set ${k.ref} = $${k.key.length + 1}, ${k.storage} = $${k.key.length + 2}
             where ${k.key.map((c, i) => `${c} = $${i + 1}`).join(" and ")}`,
            [...k.key.map((c) => r[c]), ref, target]);
          await storage.remove(r.storage, [r.ref]).catch(() => {});
          moved++;
        } catch (e) {
          failed++;
          console.error(`  ${k.label} ${id}: ${e.message}`);
          // Mark nothing; stop rather than loop forever on the same failing rows.
          if (failed >= 5) throw new Error("Too many failures; stopping.");
        }
      }
      process.stdout.write(`\r  moved ${moved}`);
    }
  }
  console.log(`\nDone: ${moved} moved, ${failed} failed.`);
} finally {
  await pool.end();
}
