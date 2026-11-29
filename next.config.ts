import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // sql.js ships a wasm file; keep it external on the server so Node resolves it from node_modules.
  serverExternalPackages: ["sql.js", "linkedin-jobs-api"],
  outputFileTracingIncludes: {
    "/api/**": ["./node_modules/sql.js/dist/sql-wasm.wasm", "./data/**/*.json", "./data/**/*.jsonl"],
  },
};

export default nextConfig;
