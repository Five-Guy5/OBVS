import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./test/e2e",
  testMatch: "**/*.spec.ts",
  outputDir: "./test-results/e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 8_000 },
  reporter: [
    ["list"],
    ["html", { outputFolder: "playwright-e2e-report", open: "never" }],
  ],
  use: {
    baseURL: "http://127.0.0.1:3202",
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 1,
    actionTimeout: 10_000,
    navigationTimeout: 20_000,
    trace: "retain-on-failure",
  },
  webServer: {
    command: "node test/e2e/start-server.mjs",
    url: "http://127.0.0.1:3202/admin",
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
