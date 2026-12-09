// Runs under plain tsx: adds Nomad Dev and Kestrel Accounting, the way the customer seed writes them, to the e2e
// throwaway database without resetting it.
import { getDb } from "@/db/client";
import { CUSTOMER_SEED, PRODUCTION_SPECS } from "@/db/seed/customers";
import { ensureWorkspaces } from "@/db/seed/ensure";

const password = process.env.SEED_PASSWORD;
if (!password) throw new Error("SEED_PASSWORD is not set");
const specs = PRODUCTION_SPECS.filter((s) => s.key === "nomad-dev" || s.key === "kestrel-accounting");
const result = await ensureWorkspaces(getDb(), { specs, seed: CUSTOMER_SEED, now: new Date(), passwords: { persona: password, smoke: `${password}-smoke` } });
if (result.outcomes.some((o) => o.result !== "created")) throw new Error("the customer fixture did not create every workspace");
process.exit(0);
