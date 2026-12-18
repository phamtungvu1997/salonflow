import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import postgres from "postgres";
import { findPgBin } from "./pg-bin.mjs";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is required.");
  process.exit(1);
}
const source = new URL(url);
const scratch = `salonflow_drill_${Date.now()}`;
const adminUrl = new URL(url);
adminUrl.pathname = "/postgres";
const admin = postgres(adminUrl.toString(), { max: 1 });
await admin.unsafe(`CREATE DATABASE ${scratch}`);
await admin.end();
const scratchUrl = new URL(url);
scratchUrl.pathname = `/${scratch}`;
const restore = spawnSync(findPgBin("pg_restore"), [
  "--dbname", scratchUrl.toString(), "--no-owner", "--exit-on-error", process.argv[2] ?? "",
], { stdio: "inherit" });
const sql = postgres(scratchUrl.toString(), { max: 1 });
let report = "restore failed";
try {
  if (restore.status !== 0 || !process.argv[2]) throw new Error("pg_restore failed");
  const [{ salons }] = await sql`SELECT count(*)::int AS salons FROM salons`;
  const [{ appointments }] = await sql`SELECT count(*)::int AS appointments FROM appointments`;
  const overlap = await sql`SELECT 1 FROM resource_allocations a JOIN resource_allocations b
    ON a.resource_id = b.resource_id AND a.id < b.id AND a.active AND b.active
    AND a.period && b.period LIMIT 1`;
  report = [
    `# Restore drill`,
    ``,
    `- Scratch database: ${scratch}`,
    `- Salons: ${salons}`,
    `- Appointments: ${appointments}`,
    `- Overlapping active allocations: ${overlap.length}`,
    `- Result: ${overlap.length === 0 ? "passed" : "failed"}`,
  ].join("\n");
  if (overlap.length) process.exitCode = 1;
} finally {
  await sql.end();
  const cleanup = postgres(adminUrl.toString(), { max: 1 });
  await cleanup.unsafe(`DROP DATABASE IF EXISTS ${scratch} WITH (FORCE)`);
  await cleanup.end();
}
mkdirSync(path.join(process.cwd(), "docs", "reports"), { recursive: true });
const target = path.join(process.cwd(), "docs", "reports", "RESTORE_DRILL_REPORT.md");
writeFileSync(target, `${report}\n`);
console.log(report);
