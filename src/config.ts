import { z } from "zod";

const schema = z.object({
  PORT: z.coerce.number().default(3000),
  MONGODB_URI: z.string().default("mongodb://localhost:27017/x402gateway"),
  FACILITATOR_URL: z.string().url().default("https://x402.org/facilitator"),
  ADMIN_API_KEY: z.string().min(32),
  ORIGIN_TIMEOUT_MS: z.coerce.number().default(30_000),
  MAX_BODY_BYTES: z.coerce.number().default(10 * 1024 * 1024),
  NODE_ENV: z
    .enum(["development", "production", "test"])
    .default("development"),
});

export type Config = z.infer<typeof schema>;

function loadConfig(): Config {
  const result = schema.safeParse(process.env);
  if (!result.success) {
    console.error("Invalid configuration:\n", result.error.flatten());
    process.exit(1);
  }
  return result.data;
}

export const config = loadConfig();
