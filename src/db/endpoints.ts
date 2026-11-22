import { Collection } from "mongodb";
import { getDb } from "./client.js";
import type { Endpoint } from "../types.js";

function col(): Collection<Omit<Endpoint, "_id"> & { _id: string }> {
  return getDb().collection("endpoints");
}

export async function ensureIndexes(): Promise<void> {
  await col().createIndex({ ownerId: 1 });
  await col().createIndex({ createdAt: 1 });
}

export async function findEndpoint(id: string): Promise<Endpoint | null> {
  return col().findOne({ _id: id }) as Promise<Endpoint | null>;
}

export async function insertEndpoint(
  doc: Omit<Endpoint, "createdAt">
): Promise<string> {
  const full = { ...doc, createdAt: new Date() };
  await col().insertOne(full);
  return full._id;
}

export async function listEndpoints(ownerId?: string): Promise<Endpoint[]> {
  const filter = ownerId ? { ownerId } : {};
  return col().find(filter).toArray() as Promise<Endpoint[]>;
}

export async function deleteEndpoint(id: string): Promise<boolean> {
  const result = await col().deleteOne({ _id: id });
  return result.deletedCount === 1;
}
