import "dotenv/config";
import { z } from "zod";
import { parseLinkPattern } from "../utils/link-pattern.js";

// The only file that reads process.env. The app stops here if a setting is missing or wrong.

const list = z.string().transform((value) =>
  value.split(",").map((item) => item.trim()).filter(Boolean),
);
const flag = z.enum(["true", "false"]).transform((value) => value === "true");
const httpsOrigin = z.string().refine(
  (value) => URL.canParse(value) && new URL(value).protocol === "https:" && new URL(value).origin === value,
  "must be an https origin without a path, for example https://meet.example.com",
);

const linkPattern = z.string().transform((value, context) => {
  const pattern = parseLinkPattern(value);
  if (!pattern) {
    context.addIssue("must look like https://meet.example.com/m/{code} or https://bridge.example.com/room?roomId={code}");
    return z.NEVER;
  }
  return pattern;
});

const schema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().min(0).max(65535).default(4000),
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(0),
    FRONTEND_URL: z.url().default("http://localhost:5173"),
    CORS_ORIGINS: list.default(["http://localhost:5173"]),

    DATABASE_URL: z.string().min(1),
    REDIS_URL: z.string().regex(/^rediss?:\/\//, "must start with redis:// or rediss://"),

    JWT_SECRET: z.string().min(32),
    SESSION_TTL_HOURS: z.coerce.number().positive().default(168),
    REQUIRE_EMAIL_VERIFICATION: flag.default(false),

    EMAIL_DRIVER: z.enum(["log", "smtp"]).default("log"),
    EMAIL_FROM: z.string().default("Shadow <no-reply@shadow.local>"),
    SMTP_HOST: z.string().optional(),
    SMTP_PORT: z.coerce.number().int().default(587),
    SMTP_USER: z.string().optional(),
    SMTP_PASSWORD: z.string().optional(),

    ENCRYPTION_KEY: z.string().refine(
      (value) => Buffer.from(value, "base64").length === 32,
      "must be 32 random bytes in base64",
    ).transform((value) => Buffer.from(value, "base64")),
    SECRET_STORE: z.enum(["database", "gcp"]).default("database"),
    GCP_PROJECT_ID: z.string().optional(),

    // Live mode is not built: no verified Bridge integration details were supplied.
    BRIDGE_MODE: z.literal("simulation", "only 'simulation' is supported in this release").default("simulation"),
    BRIDGE_ORIGIN: httpsOrigin.default("https://bridge.example.test"),
    BRIDGE_MEETING_LINKS: list.pipe(z.array(linkPattern).min(1)).prefault("https://meet.example.test/m/{code}"),
    EXECUTION_ENABLED: flag.default(true),
  })
  .superRefine((value, context) => {
    const need = (name, why) => {
      if (!value[name]) context.addIssue({ code: "custom", path: [name], message: `is required ${why}` });
    };
    if (value.EMAIL_DRIVER === "smtp") need("SMTP_HOST", "when EMAIL_DRIVER=smtp");
    if (value.SECRET_STORE === "gcp") need("GCP_PROJECT_ID", "when SECRET_STORE=gcp");
    if (value.NODE_ENV === "production" && value.EMAIL_DRIVER === "log") {
      context.addIssue({ code: "custom", path: ["EMAIL_DRIVER"], message: "must be smtp in production, because log prints private links" });
    }
  });

// An empty line in .env means "not set".
const provided = Object.fromEntries(Object.entries(process.env).filter(([, value]) => value !== ""));
const result = schema.safeParse(provided);

if (!result.success) {
  const problems = result.error.issues.map((issue) => `  - ${issue.path.join(".")}: ${issue.message}`);
  console.error(`Invalid environment. Fix these settings in .env:\n${problems.join("\n")}`);
  process.exit(1);
}

export const env = Object.freeze(result.data);
