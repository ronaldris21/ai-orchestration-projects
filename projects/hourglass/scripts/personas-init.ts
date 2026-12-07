// pnpm personas:init — creates .env.personas with a random PERSONA_PASSWORD if it has none. Never prints the value.
import { initPersonasFile } from "./lib/personas";

const result = initPersonasFile();
console.log(
  result === "created"
    ? "created .env.personas with a new PERSONA_PASSWORD (mode 600)"
    : ".env.personas already has a PERSONA_PASSWORD; kept it",
);
