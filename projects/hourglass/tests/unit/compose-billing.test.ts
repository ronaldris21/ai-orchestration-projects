// Which containers get a billing provider (CLK-456). Read as text on purpose: `docker compose config` would print the
// env files. A setting that reached production by mistake is refused at boot too (src/server/plan.ts).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(join(import.meta.dirname, "../..", file), "utf8");
const BILLING = /\b(BILLING|STRIPE)_[A-Z_]+/g;

/** A service's own lines, without comments. */
function service(text: string, name: string): string {
  const lines = text.split("\n").filter((l) => !/^\s*#/.test(l));
  const start = lines.indexOf(`  ${name}:`);
  const end = lines.findIndex((l, i) => i > start && /^ {0,2}\S/.test(l));
  return start < 0 ? "" : lines.slice(start, end < 0 ? undefined : end).join("\n");
}

describe("billing settings in compose", () => {
  const main = read("infra/docker-compose.yml");

  it("production has none", () => {
    expect(service(main, "app-prod")).toContain("APP_ENV: production");
    expect(service(main, "app-prod").match(BILLING)).toBeNull();
  });

  it("the block every app container shares has none", () => {
    expect(main.slice(0, main.indexOf("\nservices:")).match(BILLING)).toBeNull();
  });

  it("the scan sees one", () => {
    expect(service('services:\n  app-prod:\n    environment: { BILLING_PROVIDER: "fake" }\n  other:\n', "app-prod").match(BILLING)).toEqual(["BILLING_PROVIDER"]);
  });
});

describe("the deploy rehearsal, which runs on a copy of production", () => {
  it("never names a billing setting", () => {
    expect(read("scripts/lib/deploy/docker.ts").match(BILLING)).toBeNull();
  });
});
