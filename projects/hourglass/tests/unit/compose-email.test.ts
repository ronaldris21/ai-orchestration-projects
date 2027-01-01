// Which app containers use the local mailbox, and that production and the deploy rehearsal get no email setting
// (CLK-452). Read as text on purpose: `docker compose config` would print the env files. A mailbox that reached production
// by mistake is refused at boot too (src/server/mailer.ts).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(join(import.meta.dirname, "../..", file), "utf8");
const EMAIL = /\bEMAIL_[A-Z_]+/g;

/** A service's own lines, without comments. */
function service(text: string, name: string): string {
  const lines = text.split("\n").filter((l) => !/^\s*#/.test(l));
  const start = lines.indexOf(`  ${name}:`);
  const end = lines.findIndex((l, i) => i > start && /^ {0,2}\S/.test(l));
  return start < 0 ? "" : lines.slice(start, end < 0 ? undefined : end).join("\n");
}

const main = read("infra/docker-compose.yml");
const dev = read("infra/docker-compose.app-dev.yml");

describe("email settings in compose", () => {
  it.each([
    ["app-dev", dev],
    ["app-test", main],
  ])("%s uses the mailbox, as a literal that no env file or shell can change", (name, text) => {
    const environment = service(text, name).split("\n").find((l) => /^ {4}environment: \{/.test(l));
    expect(environment?.match(/\bEMAIL_\w+: [^,}]+/g)?.map((s) => s.trim())).toEqual(["EMAIL_TRANSPORT: mailbox"]);
  });

  it("production has none", () => {
    expect(service(main, "app-prod")).toContain("APP_ENV: production");
    expect(service(main, "app-prod").match(EMAIL)).toBeNull();
  });

  it("the block every app container shares has none", () => {
    expect(main.slice(0, main.indexOf("\nservices:")).match(EMAIL)).toBeNull();
  });

  it("the scan sees one", () => {
    expect(service("services:\n  app-prod:\n    environment: { EMAIL_TRANSPORT: mailbox }\n  other:\n", "app-prod").match(EMAIL)).toEqual(["EMAIL_TRANSPORT"]);
  });
});

describe("the deploy rehearsal, which runs on a copy of production", () => {
  it("never names an email setting", () => {
    expect(read("scripts/lib/deploy/docker.ts").match(EMAIL)).toBeNull();
  });
});
