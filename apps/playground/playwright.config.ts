// The page in real browsers: Chromium, Firefox and WebKit on a desktop, and
// WebKit as an iPhone and an iPad. Safari 15, the oldest the page supports,
// is not one Playwright can run; test/browser-floor.test.mjs covers it.
import { defineConfig, devices } from "@playwright/test";

import { COMPLETE } from "./test/fixtures.ts";

const PORT = 8097;

export default defineConfig({
  testDir: "test/browser",
  // Each browser opens the page once before any test does (test/browser/warm-up.ts).
  globalSetup: "./test/browser/warm-up.ts",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: process.env.CI ? [["list"], ["github"]] : "list",
  timeout: 30_000,
  use: {
    baseURL: `http://127.0.0.1:${PORT}/playground/`,
    trace: "retain-on-failure",
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
    { name: "iphone", use: { ...devices["iPhone 13"] } },
    { name: "ipad", use: { ...devices["iPad Mini"] } },
  ],
  // The server as it starts in production, signed out and with no platform: the
  // page a family meets first. The settings are the tests' made-up ones.
  webServer: {
    command: "node src/server.ts",
    url: `http://127.0.0.1:${PORT}/playground/`,
    env: { ...COMPLETE, PLAYGROUND_HOST: "127.0.0.1", PLAYGROUND_PORT: String(PORT) },
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
