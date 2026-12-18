import { readFileSync } from "node:fs";
import postgres from "postgres";
import { reconcileSalonized } from "../src/lib/import/salonized/engine.mjs";
import { runSalonizedImport } from "../src/server/salonized-import";
import { databaseUrl, startLocalPostgres } from "./postgres-local.mjs";

const file = process.argv.find((arg) => arg.endsWith(".csv"));
const execute = process.argv.includes("--execute");
const salonId = process.argv.find((arg) => arg.startsWith("--salon="))?.slice("--salon=".length) ?? "salon_jeannie";
if (!file) {
  console.error("Usage: npm run import:salonized -- <file.csv> [--execute] [--salon=salon_jeannie]");
  process.exit(1);
}
const csv = readFileSync(file, "utf8");
if (!execute) {
  const report = reconcileSalonized(csv);
  console.log(JSON.stringify({
    customers: report.customers.length,
    appointments: report.appointments.length,
    errors: report.errors,
    dryRun: true,
  }, null, 2));
  process.exit(report.errors.length ? 1 : 0);
}

if (!process.env.DATABASE_URL) await startLocalPostgres();
const sql = postgres(process.env.DATABASE_URL ?? databaseUrl(), { max: 1 });
const [actor] = await sql<{ user_id: string }[]>`
  SELECT user_id FROM user_salon_roles WHERE salon_id = ${salonId} AND role = 'owner' LIMIT 1
`;
if (!actor) {
  console.error("No owner account for this salon. Run npm run auth:provision-owner first.");
  process.exit(1);
}
const result = await runSalonizedImport(sql, csv, { salonId, actorUserId: actor.user_id, dryRun: false });
await sql.end();
console.log(JSON.stringify({
  customers: result.customers,
  booked: result.booked,
  errors: result.errors,
  unmappedStaff: result.unmappedStaff,
  unmappedServices: result.unmappedServices,
}, null, 2));
process.exit(result.errors?.length ? 1 : 0);
