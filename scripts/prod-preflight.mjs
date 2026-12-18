import postgres from "postgres";
import { existsSync } from "node:fs";
import path from "node:path";
import { isProductionRuntime } from "./production-guard.mjs";
import { findPgBin } from "./pg-bin.mjs";
import { databaseUrl, startLocalPostgres } from "./postgres-local.mjs";

const problems = [];
if (isProductionRuntime() && !process.env.DATABASE_URL) problems.push("DATABASE_URL");
if (isProductionRuntime() && (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 16)) {
  problems.push("SESSION_SECRET");
}
if (isProductionRuntime() && !process.env.TREATWELL_WEBHOOK_SECRET) problems.push("TREATWELL_WEBHOOK_SECRET");
const dump = findPgBin("pg_dump");
if (!existsSync(dump)) problems.push("pg_dump binary");
const backupDir = process.env.BACKUP_DIR ?? path.join(process.cwd(), "backups");
if (isProductionRuntime() && !existsSync(backupDir)) problems.push("BACKUP_DIR");

if (!process.env.DATABASE_URL) {
  try {
    await startLocalPostgres();
  } catch (error) {
    problems.push(error instanceof Error ? error.message : "database");
  }
}
const sql = postgres(process.env.DATABASE_URL ?? databaseUrl(), { max: 1 });
try {
  await sql`SELECT 1`;
  const migrations = await sql`SELECT 1 FROM schema_migrations WHERE filename = '0016_production_launch.sql'`;
  if (!migrations.length) problems.push("migration 0016_production_launch.sql");
  if (isProductionRuntime()) {
    const [{ synthetic }] = await sql`SELECT count(*)::int AS synthetic FROM users WHERE synthetic`;
    const [{ owners }] = await sql`
      SELECT count(*)::int AS owners FROM user_salon_roles WHERE role = 'owner'
    `;
    if (synthetic > 0) problems.push(`${synthetic} synthetic users`);
    if (owners < 1) problems.push("no owner account");
  }
} catch (error) {
  problems.push(error instanceof Error ? error.message : "database query");
} finally {
  await sql.end();
}

if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log("preflight passed");
