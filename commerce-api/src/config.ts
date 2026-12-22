import { z } from "zod";
import { resolveDatabaseUrl } from "./database-env.js";
import { firebaseWebDefaults } from "./firebase-web-config.js";
const schema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4020),
  DATABASE_URL: z.string().min(1),
  JWT_SECRET: z.string().min(32),
  JWT_REFRESH_SECRET: z.string().min(32),
  INTEGRATION_ENCRYPTION_KEY: z.string().min(32),
  INTEGRATION_ENCRYPTION_PREVIOUS_KEY: z.preprocess(value => value === "" ? undefined : value, z.string().min(32).optional()),
  CORS_ORIGINS: z.string().default("http://localhost:5190"),
  TRUST_PROXY: z.string().default(""),
  USE_DATABASE: z.enum(["true", "false"]).default("false").transform(value => value === "true"),
  FIREBASE_PROJECT_ID: z.string().optional(),
  FIREBASE_API_KEY: z.string().optional(),
  FIREBASE_AUTH_DOMAIN: z.string().optional(),
  FIREBASE_APP_ID: z.string().optional(),
  GOOGLE_AUTH_ENABLED: z.enum(["true", "false"]).optional(),
  MICROSOFT_AUTH_ENABLED: z.enum(["true", "false"]).optional(),
  FACEBOOK_AUTH_ENABLED: z.enum(["true", "false"]).optional(),
  APPLE_AUTH_ENABLED: z.enum(["true", "false"]).optional(),
  MOBILE_OTP_ENABLED: z.enum(["true", "false"]).optional(),
  LOCAL_SETTLEMENT_INBOX: z.string().trim().min(1).max(1000).optional(),
  LOCAL_SETTLEMENT_POLL_SECONDS: z.coerce.number().int().min(5).max(3600).optional(),
  LOCAL_STAFF_ACCESS: z.enum(["true", "false"]).optional(),
  LOCAL_PASSWORD_AUTH: z.enum(["true", "false"]).optional(),
  LOCAL_COMMERCE_ASSISTANT_MODEL: z.string().trim().min(1).max(100).optional(),
  UPLOAD_DIR: z.string().default("uploads"),
  PUBLIC_UPLOAD_BASE_URL: z.string().url().refine(value => {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash;
  }).default("http://localhost:4020/uploads"),
  MEDIA_STORAGE_PROVIDER: z.enum(["local", "s3"]).optional(),
  S3_ENDPOINT: z.string().optional(),
  S3_ACCESS_KEY: z.string().optional(),
  S3_SECRET_KEY: z.string().optional(),
  S3_SESSION_TOKEN: z.string().optional(),
  S3_BUCKET: z.string().optional(),
  S3_REGION: z.string().optional(),
  S3_KEY_PREFIX: z.string().optional(),
  VERCEL: z.string().optional(),
});
export type AppConfig = z.infer<typeof schema>;

const productionSecretNames = ["JWT_SECRET", "JWT_REFRESH_SECRET", "INTEGRATION_ENCRYPTION_KEY"] as const;
const placeholderSecrets = new Set([
  "replace-with-64-random-characters",
  "replace-with-another-64-random-characters",
  "base64-encoded-32-byte-key",
]);
function requireProductionSecrets(config: AppConfig) {
  const values = productionSecretNames.map(name => config[name]);
  if (config.INTEGRATION_ENCRYPTION_PREVIOUS_KEY) values.push(config.INTEGRATION_ENCRYPTION_PREVIOUS_KEY);
  if (values.some(value => !value.trim() || value !== value.trim() || placeholderSecrets.has(value.toLowerCase())))
    throw new Error("Invalid production configuration: use configured signing and encryption secrets.");
  if (new Set(values).size !== values.length)
    throw new Error("Invalid production configuration: signing, refresh and encryption secrets must be distinct.");
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  // Override the complete Firebase configuration together, never mix projects.
  const firebaseDefaults = Object.keys(firebaseWebDefaults).some(key => env[key] !== undefined)
    ? {} : firebaseWebDefaults;
  const parsed = schema.safeParse({ ...firebaseDefaults, ...env, DATABASE_URL: resolveDatabaseUrl(env) });
  if (!parsed.success)
    throw new Error(
      `Invalid environment configuration: ${parsed.error.issues.map((x) => x.path.join(".")).join(", ")}`,
    );
  const config = parsed.data;
  if (config.NODE_ENV === "production") {
    requireProductionSecrets(config);
    const origins = config.CORS_ORIGINS.split(",").map((value) => value.trim());
    const unsafeOrigin = origins.some((origin) => {
      try {
        const url = new URL(origin);
        return url.protocol !== "https:" || url.origin !== origin ||
          ["localhost", "127.0.0.1", "[::1]", "0.0.0.0"].includes(url.hostname) || url.hostname.endsWith(".localhost");
      } catch {
        return true;
      }
    });
    if (unsafeOrigin)
      throw new Error("Invalid production configuration: CORS_ORIGINS must contain only explicit HTTPS origins");
    if (!config.USE_DATABASE)
      throw new Error("Invalid production configuration: USE_DATABASE must be true");
    if (!config.PUBLIC_UPLOAD_BASE_URL.startsWith("https://"))
      throw new Error("Invalid production configuration: PUBLIC_UPLOAD_BASE_URL must use HTTPS");
  }
  return config;
}
