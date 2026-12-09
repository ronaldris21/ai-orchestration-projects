// pnpm db:seed — resets the development database and fills it with Demo Co and every production workspace.
// pnpm db:seed:customers (--customers) — only adds the production workspaces that are missing, never changing a row.
// Development only: the guard runs before any database is opened. Passwords come from PERSONA_PASSWORD and
// SMOKE_PASSWORD (.env.personas) and are never printed.
import { seedBlockedReason } from "@/db/seed/guard";
import { loadAppEnv, maskSecrets, readEnvFile } from "./lib/env";
import { readPersonaSecret } from "./lib/personas";

function fail(message: string): never {
  console.error(maskSecrets(message));
  process.exit(1);
}

const customersOnly = process.argv.includes("--customers");
const early = seedBlockedReason({
  appEnv: process.env.APP_ENV,
  databaseUrl: process.env.DATABASE_URL ?? (process.env.APP_ENV === "development" ? readEnvFile("development").DATABASE_URL : undefined),
});
if (early) fail(early);
loadAppEnv("development");
const blocked = seedBlockedReason({ appEnv: process.env.APP_ENV, databaseUrl: process.env.DATABASE_URL });
if (blocked) fail(blocked);

let password: string;
let smokePassword: string;
try {
  password = readPersonaSecret("PERSONA_PASSWORD");
  smokePassword = readPersonaSecret("SMOKE_PASSWORD");
} catch (err) {
  fail(err instanceof Error ? err.message : String(err));
}

const { getDb } = await import("@/db/client");
const { CUSTOMER_SEED, DEMO_CO, DEMO_LOGIN_EMAIL, DEV_SPECS, PRODUCTION_SPECS, personaLogins } = await import("@/db/seed");
const { seedSummary } = await import("@/db/seed/ensure");
const { addWorkspaces, seedDatabase } = await import("@/db/seed/run");

const started = Date.now();
let seeded = PRODUCTION_SPECS;
const common = { password, smokePassword, seed: CUSTOMER_SEED, now: new Date() };
try {
  if (customersOnly) {
    const result = await addWorkspaces(getDb(), { ...common, specs: PRODUCTION_SPECS }, (line) => console.log(line));
    console.log(`${seedSummary(result)} in ${((Date.now() - started) / 1000).toFixed(1)}s`);
    const created = new Set(result.outcomes.filter((o) => o.result === "created").map((o) => o.key));
    seeded = PRODUCTION_SPECS.filter((s) => created.has(s.key));
  } else {
    const summary = await seedDatabase(getDb(), { ...common, specs: DEV_SPECS, reset: true });
    const rows = Object.entries(summary)
      .filter(([key]) => key !== "totalHours")
      .map(([key, value]) => `${key} ${value}`)
      .join(", ");
    console.log(`seeded development in ${((Date.now() - started) / 1000).toFixed(1)}s: ${DEV_SPECS.map((s) => s.name).join(", ")}`);
    console.log(`rows: ${rows}; ${summary.totalHours} h tracked`);
    console.log(`demo login: ${DEMO_LOGIN_EMAIL} (${DEMO_CO.name}); password: PERSONA_PASSWORD from .env.personas`);
  }
  const logins = personaLogins(seeded).map((l) => `${l.email} (${l.workspace}, ${l.role})`);
  if (logins.length > 0) console.log(`persona logins created by this run, same password: ${logins.join("; ")}`);
} catch (err) {
  fail(`seed failed: ${err instanceof Error ? err.message : String(err)}`);
}
process.exit(0);
