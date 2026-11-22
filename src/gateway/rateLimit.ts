import type { Context, Next } from "hono";

interface Window {
  count: number;
  resetAt: number;
}

// In-memory sliding window per IP. Not distributed — single-process only.
const windows = new Map<string, Window>();

const MAX_REQUESTS = 100;
const WINDOW_MS = 5 * 60 * 1000; // 5 minutes

// Prune stale entries periodically to avoid unbounded memory growth
setInterval(() => {
  const now = Date.now();
  for (const [key, w] of windows) {
    if (now >= w.resetAt) windows.delete(key);
  }
}, WINDOW_MS);

export function rateLimitMiddleware() {
  return async (c: Context, next: Next): Promise<void | Response> => {
    const ip =
      c.req.header("x-forwarded-for")?.split(",")[0].trim() ??
      c.req.header("x-real-ip") ??
      "unknown";

    const now = Date.now();
    let w = windows.get(ip);

    if (!w || now >= w.resetAt) {
      w = { count: 0, resetAt: now + WINDOW_MS };
      windows.set(ip, w);
    }

    w.count++;

    if (w.count > MAX_REQUESTS) {
      const retryAfter = Math.ceil((w.resetAt - now) / 1000);
      return c.json(
        { error: "Too many requests" },
        429,
        { "Retry-After": String(retryAfter) }
      );
    }

    await next();
  };
}
