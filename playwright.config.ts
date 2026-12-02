import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  workers: 1,
  timeout: 240_000,
  use: {
    baseURL: process.env.VEILCARD_TEST_URL ?? "https://localhost:8443",
    ignoreHTTPSErrors: true,
    channel: process.env.VEILCARD_BROWSER_CHANNEL,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
});
