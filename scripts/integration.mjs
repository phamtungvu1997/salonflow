import { spawn } from "node:child_process";
process.env.SALONFLOW_TEST_DB = `salonflow_integration_${Date.now()}`;
process.env.REMOTE_DATABASE = "0";
const { closeTestDatabase, startLocalPostgres } = await import("./postgres-local.mjs");

const pg = await startLocalPostgres();

async function run(command) {
  const child = spawn(command, {
    stdio: "inherit",
    shell: true,
    env: process.env,
  });
  const code = await new Promise((resolve) => child.on("exit", resolve));
  if ((code ?? 1) !== 0) {
    throw new Error(`${command} failed (${code})`);
  }
}

try {
  await run("node scripts/migrate.mjs");
  await run("node scripts/seed.mjs");
  await run("npx vitest run --config vitest.integration.config.ts");
} finally {
  await closeTestDatabase(pg);
}
