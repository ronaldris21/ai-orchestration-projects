import { defineConfig } from "drizzle-kit";

// `pnpm db:generate` diffs src/db/schema/index.ts against drizzle/ and writes a new SQL migration. It needs no database.
// Apply migrations with `pnpm db:migrate` (scripts/migrate.ts), never with drizzle-kit push.
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema/index.ts",
  out: "./drizzle",
  strict: true,
  verbose: true,
});
