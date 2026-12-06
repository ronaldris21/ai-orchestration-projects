// pnpm db:migrate — applies drizzle/ migrations to the database of $APP_ENV (default: development).
// Production is changed only by the deploy pipeline, which sets HOURGLASS_DEPLOY=1 after backup + rehearsal.
import { runMigrations } from "./lib/db";
import { loadAppEnv, maskSecrets, migrationBlockedReason } from "./lib/env";

const env = loadAppEnv("development");
const blocked = migrationBlockedReason(env, process.env);
if (blocked) {
  console.error(blocked);
  process.exit(1);
}
const url = process.env.DATABASE_URL;
if (!url) {
  console.error(`DATABASE_URL missing for ${env}`);
  process.exit(1);
}
const started = Date.now();
try {
  await runMigrations(url);
  console.log(`migrated ${env} (${maskSecrets(url)}) in ${Date.now() - started}ms`);
} catch (err) {
  console.error(maskSecrets(`migration failed for ${env}: ${err instanceof Error ? err.message : String(err)}`));
  process.exit(1);
}
