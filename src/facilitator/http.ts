import { HTTPFacilitatorClient } from "@x402/core/http";
import type { Facilitator, VerifyResult, SettleResult } from "./interface.js";
import type { PaymentPayload, PaymentRequirements } from "./interface.js";
import { config } from "../config.js";

class HttpFacilitator implements Facilitator {
  private readonly client: HTTPFacilitatorClient;

  constructor(url: string) {
    this.client = new HTTPFacilitatorClient({ url });
  }

  async verify(
    payload: PaymentPayload,
    requirements: PaymentRequirements
  ): Promise<VerifyResult> {
    const r = await this.client.verify(payload, requirements);
    return {
      isValid: r.isValid,
      invalidReason: r.invalidReason,
      invalidMessage: r.invalidMessage,
      payer: r.payer,
    };
  }

  async settle(
    payload: PaymentPayload,
    requirements: PaymentRequirements
  ): Promise<SettleResult> {
    const r = await this.client.settle(payload, requirements);
    return {
      success: r.success,
      transaction: r.transaction,
      network: r.network,
      payer: r.payer,
      errorReason: r.errorReason,
      errorMessage: r.errorMessage,
    };
  }
}

export function createFacilitator(): Facilitator {
  return new HttpFacilitator(config.FACILITATOR_URL);
}
