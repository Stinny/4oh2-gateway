// Entry point — run with: tsx gateway.js
// Production: tsc && node dist/server.js
import { loadEnvFile } from "node:process";
try { loadEnvFile(); } catch { /* no .env file — env vars must be set externally */ }
await import("./src/server.ts");
