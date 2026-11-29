import { defineConfig } from "@playwright/test";

/**
 * Happy-path e2e. Locally it builds-and-starts the app; against a deployment:
 *   E2E_BASE_URL=https://your-app.vercel.app pnpm e2e
 */
const base = process.env.E2E_BASE_URL;

export default defineConfig({
  testDir: "e2e",
  timeout: 120_000,
  expect: { timeout: 20_000 },
  use: { baseURL: base ?? "http://localhost:3200", viewport: { width: 1360, height: 900 }, screenshot: "only-on-failure" },
  webServer: base ? undefined : { command: "pnpm start --port 3200", url: "http://localhost:3200", reuseExistingServer: true, timeout: 120_000 },
});
