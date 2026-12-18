import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { findPgBin } from "./pg-bin.mjs";

const outDir = process.env.BACKUP_DIR ?? path.join(process.cwd(), "backups");
mkdirSync(outDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const file = path.join(outDir, `salonflow-${stamp}.dump`);
const dump = findPgBin("pg_dump");
const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is required.");
  process.exit(1);
}
const result = spawnSync(dump, ["--format=custom", "--file", file, "--dbname", url], { stdio: "inherit" });
if (result.status !== 0) process.exit(result.status ?? 1);
const hash = createHash("sha256").update(readFileSync(file)).digest("hex");
writeFileSync(`${file}.sha256`, `${hash}  ${path.basename(file)}\n`);
const files = readdirSync(outDir).filter((name) => name.endsWith(".dump")).sort();
for (const old of files.slice(0, Math.max(0, files.length - 14))) {
  rmSync(path.join(outDir, old), { force: true });
  rmSync(path.join(outDir, `${old}.sha256`), { force: true });
}
console.log(JSON.stringify({ file, sha256: hash }));
