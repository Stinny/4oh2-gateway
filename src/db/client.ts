import { MongoClient, Db } from "mongodb";
import { config } from "../config.js";

let mongoClient: MongoClient | null = null;
let database: Db | null = null;

export async function connect(): Promise<void> {
  mongoClient = new MongoClient(config.MONGODB_URI);
  await mongoClient.connect();
  database = mongoClient.db();
}

export function getDb(): Db {
  if (!database) throw new Error("DB not connected — call connect() first");
  return database;
}

export async function disconnect(): Promise<void> {
  await mongoClient?.close();
  mongoClient = null;
  database = null;
}
