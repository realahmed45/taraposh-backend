import "dotenv/config";
import { z } from "zod";

/**
 * Every environment variable is validated here, once, at start-up.
 * Each integration has a "mock" mode so the system runs locally with no keys.
 */
const bool = z
  .enum(["true", "false", "1", "0"])
  .optional()
  .transform((v) => v === "true" || v === "1");

const schema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().positive().default(4000),
    MONGODB_URI: z.string().min(1).default("mongodb://127.0.0.1:27017/dassitare?replicaSet=rs0"),

    /** Public URL of the store (the Vercel site). Used in every customer link. */
    PUBLIC_SITE_URL: z.string().url().default("http://localhost:3000"),
    /** Comma separated origins allowed to call the API directly (the store, when not proxied). */
    CORS_ORIGINS: z.string().default("http://localhost:3000"),

    /** Long random secret for signing customer links (>= 32 chars). */
    LINK_SIGNING_SECRET: z.string().min(32).default("dev-only-link-secret-change-me-0123456789"),
    /** Long random secret used to encrypt 2FA secrets at rest (>= 32 chars). */
    DATA_ENCRYPTION_KEY: z.string().min(32).default("dev-only-encryption-key-change-me-0123456"),

    /** Run the job worker inside the web process (handy on a single Render instance). */
    RUN_WORKER_IN_WEB: bool,

    EMAIL_PROVIDER: z.enum(["mock", "resend"]).default("mock"),
    RESEND_API_KEY: z.string().optional(),
    RESEND_WEBHOOK_SECRET: z.string().optional(),
    EMAIL_FROM: z.string().default("Das Sitare <orders@dassitare.com>"),
    EMAIL_REPLY_TO: z.string().default("hello@dassitare.com"),
    /** The owner's own inbox. Always gets every owner alert, whatever is set in admin. */
    OWNER_EMAIL: z.string().email().optional(),
    /** off = emails to customers are not sent (use until the sending domain is verified). */
    EMAIL_CUSTOMERS: z.enum(["on", "off"]).default("on"),

    WHATSAPP_PROVIDER: z.enum(["mock", "cloud", "off"]).default("mock"),
    WHATSAPP_TOKEN: z.string().optional(),
    WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),
    WHATSAPP_APP_SECRET: z.string().optional(),
    WHATSAPP_VERIFY_TOKEN: z.string().optional(),
    WHATSAPP_API_VERSION: z.string().default("v27.0"),
    WHATSAPP_TEMPLATE_LANG: z.string().default("en"),
    /** Graph API version for the Conversions API. */
    META_API_VERSION: z.string().default("v27.0"),

    STORAGE_PROVIDER: z.enum(["mock", "cloudinary"]).default("mock"),
    CLOUDINARY_CLOUD_NAME: z.string().optional(),
    CLOUDINARY_API_KEY: z.string().optional(),
    CLOUDINARY_API_SECRET: z.string().optional(),
    CLOUDINARY_FOLDER: z.string().default("dassitare"),
    /** Public base URL of this API, used for locally stored (mock) images. */
    PUBLIC_API_URL: z.string().url().default("http://localhost:4000"),

    BACKUP_PROVIDER: z.enum(["mock", "s3"]).default("mock"),
    BACKUP_S3_ENDPOINT: z.string().optional(),
    BACKUP_S3_REGION: z.string().default("auto"),
    BACKUP_S3_BUCKET: z.string().optional(),
    BACKUP_S3_ACCESS_KEY_ID: z.string().optional(),
    BACKUP_S3_SECRET_ACCESS_KEY: z.string().optional(),

    META_CAPI_PROVIDER: z.enum(["mock", "live", "off"]).default("mock"),
    META_PIXEL_ID: z.string().optional(),
    META_CAPI_TOKEN: z.string().optional(),
    META_TEST_EVENT_CODE: z.string().optional(),

    COURIER_PROVIDER: z.enum(["manual"]).default("manual"),


    LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
    /** Number of proxies in front of the API (Render = 1, Vercel rewrite + Render = 2). Used for client IPs in rate limits. */
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
  })
  .superRefine((env, ctx) => {
    const need = (cond: boolean, keys: (keyof typeof env)[], why: string) => {
      if (!cond) return;
      for (const k of keys) {
        if (!env[k]) ctx.addIssue({ code: "custom", path: [k], message: `${String(k)} is required when ${why}` });
      }
    };
    need(env.EMAIL_PROVIDER === "resend", ["RESEND_API_KEY"], "EMAIL_PROVIDER=resend");
    need(
      env.WHATSAPP_PROVIDER === "cloud",
      ["WHATSAPP_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_APP_SECRET", "WHATSAPP_VERIFY_TOKEN"],
      "WHATSAPP_PROVIDER=cloud",
    );
    need(
      env.STORAGE_PROVIDER === "cloudinary",
      ["CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"],
      "STORAGE_PROVIDER=cloudinary",
    );
    need(
      env.BACKUP_PROVIDER === "s3",
      ["BACKUP_S3_BUCKET", "BACKUP_S3_ACCESS_KEY_ID", "BACKUP_S3_SECRET_ACCESS_KEY"],
      "BACKUP_PROVIDER=s3",
    );
    need(env.META_CAPI_PROVIDER === "live", ["META_PIXEL_ID", "META_CAPI_TOKEN"], "META_CAPI_PROVIDER=live");
    if (env.NODE_ENV === "production") {
      for (const k of ["LINK_SIGNING_SECRET", "DATA_ENCRYPTION_KEY"] as const) {
        if (env[k].startsWith("dev")) {
          ctx.addIssue({ code: "custom", path: [k], message: `${k} must be set to a real random value in production` });
        }
      }
    }
  });

function load() {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`);
    console.error(`\nEnvironment is not valid:\n${lines.join("\n")}\nSee .env.example.\n`);
    process.exit(1);
  }
  return parsed.data;
}

export const env = load();
export const isProd = env.NODE_ENV === "production";
export const isTest = env.NODE_ENV === "test";
export type Env = typeof env;
