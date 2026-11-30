import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  AUTH_SECRET: z.string().min(16, "AUTH_SECRET must be at least 16 characters"),
  ALLOWED_EMAIL_DOMAIN: z.string().default("msrit.edu"),
  REDIS_URL: z.string().default("redis://localhost:6379"),
});

export function validateEnv(rawEnv: NodeJS.ProcessEnv = process.env) {
  const parsed = envSchema.safeParse(rawEnv);
  if (!parsed.success) {
    throw new Error(
      `Invalid environment configuration: ${JSON.stringify(parsed.error.flatten().fieldErrors)}`
    );
  }

  if (
    parsed.data.NODE_ENV === "production" &&
    parsed.data.AUTH_SECRET.includes("dev-secret")
  ) {
    throw new Error(
      "AUTH_SECRET must be replaced with a cryptographically random secret in production."
    );
  }

  return parsed.data;
}
