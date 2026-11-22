import { Hono } from "hono";
import { z } from "zod";
import { randomUUID } from "crypto";
import { config } from "../config.js";
import type { Endpoint } from "../types.js";
import {
  findEndpoint,
  insertEndpoint,
  listEndpoints,
  deleteEndpoint,
} from "../db/endpoints.js";

const admin = new Hono();

admin.use("/*", async (c, next) => {
  const key = c.req.header("x-admin-api-key");
  if (key !== config.ADMIN_API_KEY) {
    return c.json({ error: "Unauthorized" }, 401);
  }
  await next();
});

admin.get("/health", (c) =>
  c.json({ status: "ok", ts: new Date().toISOString() })
);

const EndpointBody = z.object({
  id: z.string().min(1).optional(),
  ownerId: z.string().min(1),
  originUrl: z.string().url(),
  methods: z
    .array(z.enum(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"]))
    .min(1)
    .default(["GET"]),
  priceUsdc: z.string().regex(/^\d+$/, "must be a whole-number string (atomic USDC units)"),
  payTo: z
    .string()
    .regex(/^0x[0-9a-fA-F]{40}$/, "must be an Ethereum address"),
  network: z.string().min(1),
  secretHeader: z.object({ name: z.string().min(1), value: z.string() }).optional(),
  successStatusCodes: z.array(z.number().int().min(100).max(599)).optional(),
  timeoutMs: z.number().int().positive().optional(),
  maxBodyBytes: z.number().int().positive().optional(),
  minBodyBytes: z.number().int().positive().optional(),
});

admin.post("/endpoints", async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  const parsed = EndpointBody.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "Validation failed", details: parsed.error.flatten() }, 400);
  }

  const { id, ...rest } = parsed.data;
  const _id = id ?? randomUUID();

  const existing = await findEndpoint(_id);
  if (existing) {
    return c.json({ error: "Endpoint ID already exists" }, 409);
  }

  await insertEndpoint({ _id, ...rest } as Omit<Endpoint, "createdAt">);
  return c.json({ id: _id }, 201);
});

admin.get("/endpoints", async (c) => {
  const ownerId = c.req.query("ownerId");
  const endpoints = await listEndpoints(ownerId);
  return c.json(endpoints);
});

admin.get("/endpoints/:id", async (c) => {
  const { id } = c.req.param();
  const endpoint = await findEndpoint(id);
  if (!endpoint) return c.json({ error: "Not found" }, 404);
  return c.json(endpoint);
});

admin.delete("/endpoints/:id", async (c) => {
  const { id } = c.req.param();
  const deleted = await deleteEndpoint(id);
  if (!deleted) return c.json({ error: "Not found" }, 404);
  return c.json({ deleted: true });
});

export { admin as adminApp };
