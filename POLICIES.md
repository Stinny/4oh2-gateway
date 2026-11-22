# Gateway Policies

## Settlement failure after origin success

**Policy: buffer and withhold.**

The gateway buffers the entire origin response body before calling the facilitator's
`/settle` endpoint. If settlement fails (network error, facilitator timeout, or
`success: false` from the facilitator), the buffered response is discarded and the
gateway returns HTTP 402 with:

```
PAYMENT-RESPONSE: <base64 SettleResponse with success:false and errorReason set>
```

The buyer's EIP-3009 authorization may already be consumed on-chain or may still be
valid depending on the failure mode. The buyer should:

1. Check the `errorReason` in the `PAYMENT-RESPONSE` header.
2. If `errorReason` is `settlement_pending`, the payment may have landed on-chain
   but the transaction hash is unknown to the gateway — the buyer should check the
   blockchain before retrying.
3. Otherwise, the authorization was not consumed. The buyer can retry with the same
   payment payload within the `validBefore` window.

**Rationale:** The alternative (returning the origin response and forgiving the
settlement failure) would let buyers get the resource for free if the facilitator
is intermittently down. The gateway is non-custodial and has no mechanism to
collect payment after the fact.

---

## Retry of an already-settled authorization

**Policy: return a clear error, no cached response.**

If a buyer presents an authorization whose `(payerAddress, nonce)` pair already
exists in the `attempts` collection with `status: "settled"`, the gateway returns:

```
HTTP 409 Conflict
{ "error": "authorization_already_used", "status": "settled" }
```

The gateway does **not** cache the original response. Reasons:

- Origin responses may be non-deterministic (e.g. real-time data, side-effect
  endpoints).
- Caching adds storage, invalidation, and security complexity out of scope for v1.
- The x402 EIP-3009 authorization is explicitly single-use by design; the buyer
  should obtain a new authorization for a new request.

If `status` is `"reserved"` or `"forwarded"` (a request is in-flight), the gateway
returns HTTP 409 with `"status": "in_progress"` and the buyer should wait and retry.

---

## Stale reserved attempts

Attempts stuck in `reserved` status are cleaned up by a MongoDB TTL index on the
`expiresAt` field. At reservation time, `expiresAt` is set to the authorization's
`validBefore` timestamp plus a 30-second buffer.

After expiry MongoDB removes the document automatically, allowing the same nonce to
be retried (though a reused nonce will be rejected on-chain by the USDC contract).
