# Gateway — CLAUDE.md

## What this is
An x402 HTTP payment gateway. Sellers register origin URLs with a USDC price. Buyers hit `/e/:id` — the gateway enforces payment via EIP-3009 (`TransferWithAuthorization`), forwards the request to the origin, and settles on-chain via the x402 facilitator.

Non-custodial. The gateway never holds funds — it orchestrates a signature verification + on-chain settlement.

## Two surfaces (single Hono server)
- `GET/POST /e/:id` — public paywall proxy (rate limited, CORS enabled)
- `GET/POST/DELETE /admin/*` — management API (requires `x-admin-api-key` header)

## File layout
```
src/
  server.ts              — entry: connects DB, mounts apps, starts server
  config.ts              — Zod-validated env vars, exits on bad config
  types.ts               — Endpoint and Attempt interfaces
  gateway/
    app.ts               — mounts rate limit + route handlers for /e/:id
    handler.ts           — full payment proxy logic (verify → reserve → forward → settle)
    rateLimit.ts         — in-memory per-IP rate limit (100 req / 5 min, single-process)
    ssrf.ts              — DNS-resolution SSRF guard (blocks private/loopback/metadata IPs)
  admin/
    app.ts               — CRUD endpoints for endpoint management
  db/
    client.ts            — MongoClient singleton
    endpoints.ts         — endpoints collection (CRUD)
    attempts.ts          — attempts collection (reserve, update, indexes)
  facilitator/
    http.ts              — wraps @x402/core HTTPFacilitatorClient
    interface.ts         — Facilitator, VerifyResult, SettleResult types
gateway.js               — entrypoint: loads .env then imports src/server.ts via tsx
```

## Payment flow (handler.ts)
1. No `payment-signature` header → 402 + `PAYMENT-REQUIRED` header (encoded PaymentRequired)
2. Decode + verify signature with facilitator (`x402.org/facilitator`)
3. Reserve `(payerAddress, nonce)` in MongoDB — unique index = double-spend guard
4. SSRF-check the origin URL
5. Forward request to `endpoint.originUrl` (with optional secret header injection)
6. Buffer full response body
7. Validate response (status code, body size bounds)
8. Settle on-chain via facilitator
9. If settle fails → discard buffered response, return 402 (never give content free — see POLICIES.md)
10. If settled → return origin response + `PAYMENT-RESPONSE` header

## Attempt status lifecycle
`reserved` → `forwarded` → `settled` | `failed`

Stale `reserved` attempts are TTL-cleaned by MongoDB (`expiresAt` index).

## Supported networks + USDC addresses (handler.ts)
```
"eip155:84532" → 0x036CbD53842c5426634e7929541eC2318f3dCF7e  (Base Sepolia)
"eip155:8453"  → 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913  (Base Mainnet)
```
Adding a new network: add to `USDC_BY_NETWORK` in `handler.ts`. The guard at the top of `gatewayHandler` will return 400 for any endpoint whose network isn't in the map.

## CORS (server.ts)
Applied at the root level so it covers both gateway and admin routes.
- `allowHeaders`: `content-type`, `PAYMENT-SIGNATURE`, `x-admin-api-key`
- `exposeHeaders`: `PAYMENT-REQUIRED`, `PAYMENT-RESPONSE` — required so browser JS can read these response headers from `fetch()`

## Rate limiting (gateway/app.ts + rateLimit.ts)
Applied to `/e/*` only (not admin). 100 requests per IP per 5 minutes. In-memory — does not scale across multiple instances. If horizontal scaling is ever needed, replace with Redis-backed rate limiting.

## Known quirk — Node.js fetch + streaming body (handler.ts)
Forwarding POST bodies requires `duplex: "half"` on the fetch call because `c.req.raw.body` is a ReadableStream. Node.js built-in fetch requires this flag for streaming bodies. Cast: `as RequestInit & { duplex: string }`.

## Env vars (config.ts)
| Variable | Default | Notes |
|---|---|---|
| `PORT` | 3000 | |
| `MONGODB_URI` | `mongodb://localhost:27017/x402gateway` | Atlas URI in production |
| `FACILITATOR_URL` | `https://x402.org/facilitator` | x402 testnet facilitator |
| `ADMIN_API_KEY` | — | Required, min 32 chars. Rotate before each deploy. |
| `ORIGIN_TIMEOUT_MS` | 30000 | Per-endpoint override via `endpoint.timeoutMs` |
| `MAX_BODY_BYTES` | 10485760 (10 MB) | Per-endpoint override via `endpoint.maxBodyBytes` |
| `NODE_ENV` | development | Set to `production` in deploy |

## Running
```bash
npm run dev        # tsx watch (hot reload)
npm run build      # tsc → dist/
npm start          # tsx gateway.js (production-ish, no watch)
```
In production on a platform (Railway, Fly, etc.): set env vars via platform config, not .env. The `gateway.js` entrypoint silently skips `.env` loading if the file doesn't exist.

## Policies
See `POLICIES.md` for the two key behavioral contracts:
1. Settlement failure after origin success → withhold response, return 402
2. Already-settled nonce → 409 `authorization_already_used` (no cached response)
