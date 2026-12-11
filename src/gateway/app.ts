import { Hono } from "hono";
import { gatewayHandler } from "./handler.js";
import { rateLimitMiddleware } from "./rateLimit.js";

const gateway = new Hono();

gateway.use("/e/*", rateLimitMiddleware());

gateway.get("/e/:id", gatewayHandler);
gateway.post("/e/:id", gatewayHandler);

export { gateway as gatewayApp };
