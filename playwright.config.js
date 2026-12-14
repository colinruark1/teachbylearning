// Browser tests (tests/*.spec.js) against the real app and a throwaway Postgres. `npm test`.
import { defineConfig, devices } from "@playwright/test";
import { BASE_URL } from "./tests/env.js";

const ci = Boolean(process.env.CI);

export default defineConfig({
  testDir: "tests",
  forbidOnly: ci,
  retries: ci ? 1 : 0,
  workers: 1, // the reminder scheduler, price and fake Stripe are shared by every member in the database
  reporter: ci ? [["github"], ["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: BASE_URL,
    locale: "en-US",
    timezoneId: "America/New_York",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "node tests/server.js",
    url: BASE_URL,
    reuseExistingServer: false, // anything already on the port might be using the real database
    timeout: 120_000,
    stdout: "pipe",
  },
});
