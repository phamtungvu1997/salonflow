import { execFileSync } from "node:child_process";
import { closeTestDatabase, databaseUrl, startLocalPostgres } from "./postgres-local.mjs";

export default async function globalSetup() {
  if (!process.env.SALONFLOW_TEST_DB?.startsWith("salonflow_e2e_") ||
      databaseUrl() !== process.env.DATABASE_URL || process.env.REMOTE_DATABASE !== "0") {
    throw new Error("Playwright requires an isolated local database");
  }
  const pg = await startLocalPostgres();
  try {
    for (const script of ["migrate", "seed", "seed-demo"]) {
      execFileSync(process.execPath, [`scripts/${script}.mjs`], { stdio: "inherit" });
    }
    return () => closeTestDatabase(pg);
  } catch (error) {
    await closeTestDatabase(pg);
    throw error;
  }
}
