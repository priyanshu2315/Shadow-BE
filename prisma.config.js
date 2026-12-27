import "dotenv/config";
import { defineConfig } from "prisma/config";

// Prisma CLI settings (migrations only). The running app reads its settings from src/config/env.js.
// Hosted databases often give a pooled URL for the app and a direct URL for migrations.
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  datasource: {
    url: process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL,
    shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL || undefined,
  },
});
