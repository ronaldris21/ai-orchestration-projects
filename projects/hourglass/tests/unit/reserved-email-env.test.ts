// Pins how each app container learns its APP_ENV. The reserved-email gate (src/server/reserved-email.ts) trusts it, and
// compose interpolates env_file values from the deploying shell, so the value is a literal in `environment:`, which
// overrides env_file and is never interpolated. Read as text on purpose: `docker compose config` would merge env_file.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "../..");
const read = (rel: string) => readFileSync(join(root, rel), "utf8");
const COMPOSE_FILES = ["infra/docker-compose.yml", "infra/docker-compose.app-dev.yml"];

function serviceBlock(text: string, name: string): string {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l === `  ${name}:`);
  expect(start, `service ${name} exists`).toBeGreaterThanOrEqual(0);
  const end = lines.findIndex((l, i) => i > start && /^ {0,2}\S/.test(l));
  return lines.slice(start, end < 0 ? undefined : end).join("\n");
}

function environmentLine(text: string, service: string): string {
  const line = serviceBlock(text, service)
    .split("\n")
    .find((l) => /^ {4}environment:/.test(l));
  expect(line, `${service} has a one-line environment map`).toBeDefined();
  return line ?? "";
}

describe("APP_ENV is a literal in each app container's environment", () => {
  const main = read("infra/docker-compose.yml");
  const dev = read("infra/docker-compose.app-dev.yml");

  it.each([
    ["app-prod", "production", main],
    ["app-test", "testing", main],
    ["app-dev", "development", dev],
  ])("%s sets APP_ENV: %s", (service, value, text) => {
    const entries = environmentLine(text, service).match(/\bAPP_ENV: ([^,\s}]+)/g);
    expect(entries).toEqual([`APP_ENV: ${value}`]);
  });

  it.each(COMPOSE_FILES)("%s never interpolates APP_ENV", (file) => {
    expect(read(file)).not.toMatch(/\$\{?APP_ENV/);
  });

  it("next.config.ts does not bake APP_ENV into the build", () => {
    expect(read("next.config.ts")).not.toContain("APP_ENV");
  });
});
