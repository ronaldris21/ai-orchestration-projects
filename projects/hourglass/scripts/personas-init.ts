// pnpm personas:init — creates .env.personas with a random PERSONA_PASSWORD and SMOKE_PASSWORD, adding whichever is
// missing and keeping the rest. Never prints a value.
import { initPersonasFile } from "./lib/personas";

const { created, kept } = initPersonasFile();
console.log(`created: ${created.join(", ") || "nothing"}; kept: ${kept.join(", ") || "nothing"} (.env.personas, mode 600)`);
