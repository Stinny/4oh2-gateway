import type { Network } from "@x402/core/types";

export type { Network };

export interface Endpoint {
  _id: string;
  ownerId: string;
  originUrl: string;
  methods: string[];
  priceUsdc: string;        // atomic USDC units, e.g. "10000" = $0.01
  payTo: string;            // seller wallet address
  network: Network;
  secretHeader?: {
    name: string;
    value: string;
  };
  successStatusCodes?: number[];  // defaults to 200-299
  timeoutMs?: number;
  maxBodyBytes?: number;
  minBodyBytes?: number;
  createdAt: Date;
}

export type AttemptStatus =
  | "reserved"
  | "forwarded"
  | "settled"
  | "failed"
  | "expired";

export interface Attempt {
  endpointId: string;
  payerAddress: string;
  nonce: string;            // from EIP-3009 authorization
  amount: string;
  status: AttemptStatus;
  expiresAt: Date;          // TTL — set to validBefore + 30s
  reservedAt: Date;
  forwardedAt?: Date;
  settledAt?: Date;
  failedAt?: Date;
  originStatusCode?: number;
  errorReason?: string;
  settlementTxHash?: string;
}
