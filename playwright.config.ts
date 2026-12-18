import { defineConfig, devices } from "@playwright/test";

// The server and fixture runner must never point at a developer's desk.
const PORT = 3179;
const testDb = process.env.TEST_WORKER_INDEX !== undefined && process.env.SALONFLOW_TEST_DB
  ? process.env.SALONFLOW_TEST_DB
  : `salonflow_e2e_${Date.now()}`;
process.env.SALONFLOW_TEST_DB = testDb;
process.env.REMOTE_DATABASE = "0";
process.env.DATABASE_URL = `postgres://postgres:password@127.0.0.1:${Number(process.env.PGPORT ?? 54329)}/${testDb}`;
const baseURL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: "e2e",
  globalSetup: "./scripts/playwright-global.mjs",
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: 1, // The suites share one synthetic roster and change salon settings.
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL,
    trace: "on-first-retry",
  },
  webServer: {
    command: `${process.env.CI ? "" : "npm run build && "}npm run start -- -H 127.0.0.1 -p ${PORT}`,
    url: baseURL,
    reuseExistingServer: false,
    timeout: 180_000,
    env: {
      ...process.env,
      DATABASE_URL: process.env.DATABASE_URL,
    },
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
