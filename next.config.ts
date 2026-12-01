import type { NextConfig } from "next";

/**
 * Security headers (Persona 08, QA-004). The CSP deliberately does not restrict scripts yet:
 * Next's inline bootstrap scripts need nonces and the browser SQL runner needs wasm, so a
 * script-src policy is a separate, tested change. These directives cannot break rendering.
 */
const SECURITY_HEADERS = [
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: SECURITY_HEADERS }];
  },
  // sql.js ships a wasm file; keep it external on the server so Node resolves it from node_modules.
  serverExternalPackages: ["sql.js", "linkedin-jobs-api"],
  outputFileTracingIncludes: {
    "/api/**": ["./node_modules/sql.js/dist/sql-wasm.wasm", "./data/**/*.json", "./data/**/*.jsonl"],
  },
};

export default nextConfig;
