import { Hono } from "hono";
import { gatewayHandler } from "./handler.js";

const gateway = new Hono();

gateway.get("/e/:id", gatewayHandler);
gateway.post("/e/:id", gatewayHandler);

export { gateway as gatewayApp };
