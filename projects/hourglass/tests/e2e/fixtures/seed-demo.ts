// Runs under `tsx --conditions=react-server` (the seed writer imports server-only modules): seeds a trimmed Demo Co into
// the e2e throwaway database without resetting it, so the other specs' accounts stay untouched.
import { getDb } from "@/db/client";
import { DEMO_CO } from "@/db/seed";
import { seedDatabase } from "@/db/seed/run";

const [demo, priya] = DEMO_CO.members;
if (!demo || !priya) throw new Error("DEMO_CO lost its first two members");
const spec = { ...DEMO_CO, key: "e2e-demo", weeks: 2, members: [demo, { ...priya, hasLogin: false }] };

const password = process.env.SEED_PASSWORD;
if (!password) throw new Error("SEED_PASSWORD is not set");
await seedDatabase(getDb(), { specs: [spec], password, reset: false, seed: "e2e", now: new Date() });
process.exit(0);
