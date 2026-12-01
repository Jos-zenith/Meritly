import { test } from "@playwright/test";

/**
 * Adversarial and destructive specs (many test accounts, erasure, abuse limits) run only against a
 * local server, or a staging deployment the operator names explicitly with QA_STAGING=1.
 * Never against production (Persona 08 rule).
 */
export function localOrStagingOnly() {
  const base = process.env.E2E_BASE_URL;
  const local = !base || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/.test(base);
  test.skip(!local && process.env.QA_STAGING !== "1", "destructive/adversarial spec: local or explicitly declared staging only");
}
