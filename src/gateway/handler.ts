import type { Context } from "hono";
import {
  encodePaymentRequiredHeader,
  encodePaymentResponseHeader,
  decodePaymentSignatureHeader,
} from "@x402/core/http";
import type { PaymentRequired, PaymentRequirements } from "@x402/core/types";
import type { Endpoint, Attempt } from "../types.js";
import { createFacilitator } from "../facilitator/http.js";
import { reserveAttempt, updateAttempt } from "../db/attempts.js";
import { findEndpoint } from "../db/endpoints.js";
import { assertSafeUrl, SSRFError } from "./ssrf.js";
import { config } from "../config.js";

const USDC_BY_NETWORK: Record<string, string> = {
  "eip155:84532": "0x036CbD53842c5426634e7929541eC2318f3dCF7e", // Base Sepolia
  "eip155:8453":  "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", // Base Mainnet
};

const facilitator = createFacilitator();

function buildRequirements(endpoint: Endpoint): PaymentRequirements {
  return {
    scheme: "exact",
    network: endpoint.network,
    amount: endpoint.priceUsdc,
    asset: USDC_BY_NETWORK[endpoint.network]!,
    payTo: endpoint.payTo,
    maxTimeoutSeconds: 60,
    extra: { name: "USDC", version: "2" },
  };
}

function buildPaymentRequired(
  endpoint: Endpoint,
  requestUrl: string,
  error = "PAYMENT-SIGNATURE header is required"
): PaymentRequired {
  return {
    x402Version: 2,
    error,
    resource: { url: requestUrl },
    accepts: [buildRequirements(endpoint)],
  };
}

export async function gatewayHandler(c: Context): Promise<Response> {
  const { id } = c.req.param();

  const endpoint = await findEndpoint(id);

  if (!endpoint) {
    return c.json({ error: "Endpoint not found" }, 404);
  }

  const method = c.req.method.toUpperCase();
  if (!endpoint.methods.includes(method)) {
    return c.json({ error: `Method ${method} not allowed for this endpoint` }, 405);
  }

  if (!USDC_BY_NETWORK[endpoint.network]) {
    return c.json({ error: `Unsupported network: ${endpoint.network}` }, 400);
  }

  const paymentSig = c.req.header("payment-signature");

  if (!paymentSig) {
    const encoded = encodePaymentRequiredHeader(
      buildPaymentRequired(endpoint, c.req.url)
    );
    console.log({ event: "payment_required", endpointId: id, method });
    return c.json({}, 402, { "PAYMENT-REQUIRED": encoded, "Cache-Control": "no-store" });
  }

  // Decode payment signature
  let payload;
  try {
    payload = decodePaymentSignatureHeader(paymentSig);
  } catch {
    const encoded = encodePaymentRequiredHeader(
      buildPaymentRequired(endpoint, c.req.url, "Malformed PAYMENT-SIGNATURE header")
    );
    return c.json({ error: "Malformed PAYMENT-SIGNATURE header" }, 402, { "PAYMENT-REQUIRED": encoded });
  }

  const requirements = buildRequirements(endpoint);

  // Verify payment with facilitator
  let verifyResult;
  try {
    verifyResult = await facilitator.verify(payload, requirements);
  } catch (err) {
    console.error({ event: "facilitator_verify_error", endpointId: id, err });
    return c.json({ error: "Payment verification unavailable" }, 402);
  }

  if (!verifyResult.isValid) {
    console.log({ event: "payment_verify_failed", endpointId: id, invalidReason: verifyResult.invalidReason, invalidMessage: verifyResult.invalidMessage });
    const encoded = encodePaymentRequiredHeader(
      buildPaymentRequired(endpoint, c.req.url, verifyResult.invalidReason ?? "Invalid payment")
    );
    return c.json({ error: verifyResult.invalidReason ?? "Invalid payment" }, 402, { "PAYMENT-REQUIRED": encoded });
  }

  // Extract nonce and validBefore from EIP-3009 authorization
  const authorization = (payload.payload as Record<string, unknown>).authorization as Record<string, unknown> | undefined;
  const nonce = authorization?.nonce as string | undefined;
  const validBefore = authorization?.validBefore as string | number | undefined;
  const payerAddress = verifyResult.payer ?? (authorization?.from as string | undefined);

  if (!nonce || !validBefore || !payerAddress) {
    return c.json({ error: "Incomplete payment payload" }, 400);
  }

  const expiresAt = new Date((Number(validBefore) + 30) * 1000);

  const attempt: Attempt = {
    endpointId: id,
    payerAddress,
    nonce,
    amount: endpoint.priceUsdc,
    status: "reserved",
    expiresAt,
    reservedAt: new Date(),
  };

  // Reserve nonce — the unique index prevents double-spend
  const reserveResult = await reserveAttempt(attempt);
  if (!reserveResult.reserved) {
    const status = reserveResult.existingStatus;
    if (status === "settled") {
      return c.json({ error: "authorization_already_used", status }, 409);
    }
    return c.json({ error: "authorization_in_progress", status }, 409);
  }

  // SSRF guard before forwarding
  try {
    await assertSafeUrl(endpoint.originUrl);
  } catch (err) {
    if (err instanceof SSRFError) {
      await updateAttempt(payerAddress, nonce, { status: "failed", failedAt: new Date(), errorReason: "ssrf_blocked" });
      return c.json({ error: "Invalid origin configuration" }, 500);
    }
    throw err;
  }

  // Build forwarded request headers
  const forwardHeaders = new Headers();
  const contentType = c.req.header("content-type");
  if (contentType) forwardHeaders.set("content-type", contentType);
  if (endpoint.secretHeader) {
    forwardHeaders.set(endpoint.secretHeader.name, endpoint.secretHeader.value);
  }

  const timeoutMs = endpoint.timeoutMs ?? config.ORIGIN_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  await updateAttempt(payerAddress, nonce, { status: "forwarded", forwardedAt: new Date() });

  let originResponse: Response;
  try {
    originResponse = await fetch(endpoint.originUrl, {
      method,
      headers: forwardHeaders,
      body: method !== "GET" && method !== "HEAD" ? c.req.raw.body : undefined,
      signal: controller.signal,
      duplex: "half",
    } as RequestInit & { duplex: string });
  } catch (err) {
    clearTimeout(timer);
    const errorReason = controller.signal.aborted ? "origin_timeout" : "origin_unreachable";
    await updateAttempt(payerAddress, nonce, { status: "failed", failedAt: new Date(), errorReason });
    console.error({ event: "origin_error", endpointId: id, errorReason, err });
    return c.json({ error: "Origin request failed" }, 502);
  }
  clearTimeout(timer);

  // Buffer full response body before settling (per POLICIES.md)
  const maxBytes = endpoint.maxBodyBytes ?? config.MAX_BODY_BYTES;
  const contentLength = Number(originResponse.headers.get("content-length") ?? 0);
  if (contentLength > maxBytes) {
    await updateAttempt(payerAddress, nonce, { status: "failed", failedAt: new Date(), errorReason: "response_too_large" });
    return c.json({ error: "Origin response too large" }, 502);
  }

  let responseBody: ArrayBuffer;
  try {
    responseBody = await originResponse.arrayBuffer();
  } catch {
    await updateAttempt(payerAddress, nonce, { status: "failed", failedAt: new Date(), errorReason: "origin_read_error" });
    return c.json({ error: "Failed to read origin response" }, 502);
  }

  if (responseBody.byteLength > maxBytes) {
    await updateAttempt(payerAddress, nonce, { status: "failed", failedAt: new Date(), errorReason: "response_too_large" });
    return c.json({ error: "Origin response too large" }, 502);
  }

  const originStatus = originResponse.status;
  const isSuccess = endpoint.successStatusCodes
    ? endpoint.successStatusCodes.includes(originStatus)
    : originStatus >= 200 && originStatus < 300;

  if (!isSuccess) {
    await updateAttempt(payerAddress, nonce, { status: "failed", failedAt: new Date(), errorReason: "origin_error", originStatusCode: originStatus });
    return c.json({ error: "Origin returned an error" }, 502);
  }

  if (endpoint.minBodyBytes && responseBody.byteLength < endpoint.minBodyBytes) {
    await updateAttempt(payerAddress, nonce, { status: "failed", failedAt: new Date(), errorReason: "response_too_small" });
    return c.json({ error: "Origin response too small" }, 502);
  }

  await updateAttempt(payerAddress, nonce, { originStatusCode: originStatus });

  // Settle payment — if this fails, discard the buffered response (per POLICIES.md)
  let settleResult;
  try {
    settleResult = await facilitator.settle(payload, requirements);
  } catch (err) {
    console.error({ event: "facilitator_settle_error", endpointId: id, err });
    await updateAttempt(payerAddress, nonce, { status: "failed", failedAt: new Date(), errorReason: "settlement_pending" });
    const encoded = encodePaymentResponseHeader({
      success: false,
      errorReason: "settlement_pending",
      transaction: "",
      network: endpoint.network,
    });
    return c.json({}, 402, { "PAYMENT-RESPONSE": encoded });
  }

  if (!settleResult.success) {
    console.log({ event: "payment_settle_failed", endpointId: id, errorReason: settleResult.errorReason, errorMessage: settleResult.errorMessage });
    await updateAttempt(payerAddress, nonce, {
      status: "failed",
      failedAt: new Date(),
      errorReason: settleResult.errorReason ?? "settlement_failed",
    });
    const encoded = encodePaymentResponseHeader(settleResult);
    return c.json({}, 402, { "PAYMENT-RESPONSE": encoded });
  }

  // Settled — commit and return origin response
  await updateAttempt(payerAddress, nonce, {
    status: "settled",
    settledAt: new Date(),
    settlementTxHash: settleResult.transaction,
  });

  console.log({
    event: "settled",
    endpointId: id,
    payerAddress,
    txHash: settleResult.transaction,
  });

  const responseHeaders = new Headers();
  const originContentType = originResponse.headers.get("content-type");
  if (originContentType) responseHeaders.set("content-type", originContentType);
  responseHeaders.set("PAYMENT-RESPONSE", encodePaymentResponseHeader(settleResult));

  return new Response(responseBody, { status: originStatus, headers: responseHeaders });
}
