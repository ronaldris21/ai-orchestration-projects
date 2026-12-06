// pnpm db:seed — resets the development database and fills it with Demo Co and the three customers' history.
// Development only: the guard runs before any database is opened. Passwords come from PERSONA_PASSWORD (.env.personas)
// and are never printed. Run through `tsx --conditions=react-server` (see package.json): the writer reuses the app's
// own server-only workspace module.
import { seedBlockedReason } from "@/db/seed/guard";
import { loadAppEnv, maskSecrets, readEnvFile } from "./lib/env";
import { readPersonaPassword } from "./lib/personas";

function fail(message: string): never {
  console.error(maskSecrets(message));
  process.exit(1);
}

const early = seedBlockedReason({
  appEnv: process.env.APP_ENV,
  databaseUrl: process.env.DATABASE_URL ?? (process.env.APP_ENV === "development" ? readEnvFile("development").DATABASE_URL : undefined),
});
if (early) fail(early);
loadAppEnv("development");
const blocked = seedBlockedReason({ appEnv: process.env.APP_ENV, databaseUrl: process.env.DATABASE_URL });
if (blocked) fail(blocked);

let password: string;
try {
  password = readPersonaPassword();
} catch (err) {
  fail(err instanceof Error ? err.message : String(err));
}

const { getDb } = await import("@/db/client");
const { CUSTOMER_SPECS, DEMO_CO, DEMO_LOGIN_EMAIL, DEV_SPECS } = await import("@/db/seed");
const { seedDatabase } = await import("@/db/seed/run");

const started = Date.now();
try {
  const summary = await seedDatabase(getDb(), { specs: DEV_SPECS, password, reset: true, seed: "dev", now: new Date() });
  const rows = Object.entries(summary)
    .filter(([key]) => key !== "totalHours")
    .map(([key, value]) => `${key} ${value}`)
    .join(", ");
  console.log(`seeded development in ${((Date.now() - started) / 1000).toFixed(1)}s: ${DEV_SPECS.map((s) => s.name).join(", ")}`);
  console.log(`rows: ${rows}; ${summary.totalHours} h tracked`);
  console.log(`demo login: ${DEMO_LOGIN_EMAIL} (${DEMO_CO.name}); password: PERSONA_PASSWORD from .env.personas`);
  const personas = CUSTOMER_SPECS.flatMap((s) => s.members.filter((m) => m.hasLogin !== false).map((m) => `${m.email} (${s.name}, ${m.role})`));
  console.log(`customer logins, same password: ${personas.join("; ")}`);
} catch (err) {
  fail(`seed failed: ${err instanceof Error ? err.message : String(err)}`);
}
process.exit(0);
