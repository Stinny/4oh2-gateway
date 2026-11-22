import { Collection, MongoServerError } from "mongodb";
import { getDb } from "./client.js";
import type { Attempt, AttemptStatus } from "../types.js";

function col(): Collection<Attempt> {
  return getDb().collection<Attempt>("attempts");
}

export async function ensureIndexes(): Promise<void> {
  // Atomic nonce deduplication — this is the concurrency guard
  await col().createIndex(
    { payerAddress: 1, nonce: 1 },
    { unique: true, name: "payer_nonce_unique" }
  );
  // TTL cleanup for stale reserved/failed attempts
  await col().createIndex(
    { expiresAt: 1 },
    { expireAfterSeconds: 0, name: "attempts_ttl" }
  );
  await col().createIndex({ endpointId: 1, reservedAt: -1 });
  await col().createIndex({ status: 1, expiresAt: 1 });
}

export interface ReserveResult {
  reserved: boolean;
  existingStatus?: AttemptStatus;
}

export async function reserveAttempt(
  attempt: Attempt
): Promise<ReserveResult> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await col().insertOne(attempt as any);
    return { reserved: true };
  } catch (err) {
    if (err instanceof MongoServerError && err.code === 11000) {
      const existing = await col().findOne({
        payerAddress: attempt.payerAddress,
        nonce: attempt.nonce,
      });
      return { reserved: false, existingStatus: existing?.status };
    }
    throw err;
  }
}

export async function updateAttempt(
  payerAddress: string,
  nonce: string,
  update: Partial<Attempt>
): Promise<void> {
  await col().updateOne({ payerAddress, nonce }, { $set: update });
}
