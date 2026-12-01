import { defineConfig } from "@playwright/test";

/**
 * UX capture (Persona 07): full-page screenshots + measured layout/accessibility facts for every
 * page, four student states, three viewports. Output: docs/ux/<UX_LABEL>/ (default "baseline").
 *   UX_LABEL=baseline pnpm ux:capture     before changes (visual regression reference)
 *   UX_LABEL=after    pnpm ux:capture     after changes; compare with pnpm ux:compare
 */
export default defineConfig({
  testDir: "e2e-ux",
  timeout: 600_000,
  workers: 1,
  expect: { timeout: 20_000 },
  use: { baseURL: "http://localhost:3200" },
  webServer: { command: "pnpm start --port 3200", url: "http://localhost:3200", reuseExistingServer: true, timeout: 120_000 },
});
