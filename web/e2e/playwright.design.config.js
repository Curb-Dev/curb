// No webServer, fork setup or .state.json. Every request is handled by design.spec.js.
const { defineConfig } = require("@playwright/test");

module.exports = defineConfig({
  testDir: __dirname,
  testMatch: "design.spec.js",
  workers: 1,
  reporter: "list",
  outputDir: "test-results/design",
  use: {
    baseURL: "http://127.0.0.1:8795",
    serviceWorkers: "block",
    launchOptions: { executablePath: process.env.CURB_DESIGN_CHROMIUM || undefined, args: ["--disable-logging"] },
  },
});
