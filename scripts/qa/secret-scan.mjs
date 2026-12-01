/**
 * pnpm qa:secrets — fails if a tracked (or untracked, not ignored) file contains something shaped
 * like a live credential. Prints file:line and the pattern name only, never the value.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";

const PATTERNS = {
  "Anthropic API key": /sk-ant-[A-Za-z0-9_-]{20,}/,
  "JWT (e.g. Supabase service-role key)": /eyJhbGciOi[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}/,
  "Supabase secret key": /sb_secret_[A-Za-z0-9_-]{10,}/,
  "AWS access key": /AKIA[0-9A-Z]{16}/,
  "GitHub token": /gh[pousr]_[A-Za-z0-9]{30,}/,
  "Razorpay key": /rzp_(live|test)_[A-Za-z0-9]{10,}/,
  "Private key": /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  "Assigned secret env value": /^(ANTHROPIC_API_KEY|SUPABASE_SERVICE_ROLE_KEY|SEED_SECRET|JUDGE0_AUTH|RAZORPAY_KEY_SECRET|RAZORPAY_WEBHOOK_SECRET|CRON_SECRET|ADZUNA_APP_KEY)=\S{8,}/m,
};
const SKIP = /(^|\/)(node_modules|\.next|pnpm-lock\.yaml$)|\.(png|jpe?g|gif|webp|pdf|wasm|ico|woff2?)$/;

const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard"], { encoding: "utf8" }).split("\n").filter((f) => f && !SKIP.test(f));
const hits = [];
for (const f of files) {
  let text;
  try { text = fs.readFileSync(f, "utf8"); } catch { continue; }
  const lines = text.split("\n");
  lines.forEach((line, i) => {
    for (const [name, re] of Object.entries(PATTERNS)) if (re.test(line)) hits.push(`${f}:${i + 1}  ${name}`);
  });
}
if (hits.length) {
  console.error(`Possible secrets (values not printed):\n  ${hits.join("\n  ")}\nRemove them, rotate the credential, and keep secrets in environment variables.`);
  process.exit(1);
}
console.log(`secret scan: ${files.length} files, no credential-shaped values`);
