import "dotenv/config";
import { defineConfig } from "prisma/config";

const shadowDatabaseUrl = process.env["SHADOW_DATABASE_URL"];

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "ts-node-dev --transpile-only prisma/seed.ts"
  },
  datasource: {
    url: process.env["DATABASE_URL"]!,
    // Banco descartável usado apenas por `prisma migrate dev` / `migrate diff --from-migrations`.
    ...(shadowDatabaseUrl ? { shadowDatabaseUrl } : {}),
  },
});
