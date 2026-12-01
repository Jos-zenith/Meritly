/**
 * Load .env.local then .env for tsx scripts (Next.js does this for the app, but
 * plain scripts don't). Existing environment variables are never overwritten.
 * Import this first in every script.
 */
import fs from "node:fs";
import path from "node:path";

for (const f of [".env.local", ".env"]) {
  const p = path.join(process.cwd(), f);
  if (fs.existsSync(p)) process.loadEnvFile(p);
}
