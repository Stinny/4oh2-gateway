import { Hono } from "hono";
import { cors } from "hono/cors";
import { serve } from "@hono/node-server";
import { connect, disconnect } from "./db/client.js";
import { ensureIndexes as ensureEndpointIndexes } from "./db/endpoints.js";
import { ensureIndexes as ensureAttemptIndexes } from "./db/attempts.js";
import { gatewayApp } from "./gateway/app.js";
import { adminApp } from "./admin/app.js";
import { config } from "./config.js";

const app = new Hono();

app.use(
  "/*",
  cors({
    origin: "*",
    allowHeaders: ["content-type", "PAYMENT-SIGNATURE", "x-admin-api-key"],
    exposeHeaders: ["PAYMENT-REQUIRED", "PAYMENT-RESPONSE"],
  })
);

app.route("/", gatewayApp);
app.route("/admin", adminApp);

async function main(): Promise<void> {
  await connect();
  console.log("Connected to MongoDB");

  await Promise.all([ensureEndpointIndexes(), ensureAttemptIndexes()]);
  console.log("DB indexes ensured");

  serve({ fetch: app.fetch, port: config.PORT });

  console.log(
    `x402 gateway listening on http://localhost:${config.PORT}`
  );
  console.log(`Facilitator: ${config.FACILITATOR_URL}`);
  console.log(`Environment: ${config.NODE_ENV}`);
}

async function shutdown(): Promise<void> {
  console.log("Shutting down...");
  await disconnect();
  process.exit(0);
}

process.on("SIGTERM", () => { void shutdown(); });
process.on("SIGINT",  () => { void shutdown(); });

main().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
