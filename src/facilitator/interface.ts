import type { PaymentPayload, PaymentRequirements, Network } from "@x402/core/types";

export type { PaymentPayload, PaymentRequirements, Network };

export interface VerifyResult {
  isValid: boolean;
  invalidReason?: string;
  invalidMessage?: string;
  payer?: string;
}

export interface SettleResult {
  success: boolean;
  transaction: string;
  network: Network;
  payer?: string;
  errorReason?: string;
  errorMessage?: string;
}

export interface Facilitator {
  verify(
    payload: PaymentPayload,
    requirements: PaymentRequirements
  ): Promise<VerifyResult>;
  settle(
    payload: PaymentPayload,
    requirements: PaymentRequirements
  ): Promise<SettleResult>;
}
