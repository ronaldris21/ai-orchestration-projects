import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { toJson } from "./output";
import { knownSecrets, secretValues } from "./secrets";

const dirs: string[] = [];
function envDir(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "hg-secrets-"));
  dirs.push(dir);
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body);
  return dir;
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("secretValues", () => {
  it("takes secret-named keys and the password inside a URL, and skips the rest", () => {
    const values = secretValues({
      POSTGRES_PASSWORD: "pg-pass-1",
      BETTER_AUTH_SECRET: "auth-secret-1",
      DATABASE_URL: "postgres://hourglass:p%40ss-word@localhost:54322/db",
      API_TOKEN: "tok-1",
      APP_URL: "http://localhost:3100",
      POSTGRES_USER: "hourglass",
    });
    expect(values).toEqual(expect.arrayContaining(["pg-pass-1", "auth-secret-1", "p%40ss-word", "p@ss-word", "tok-1"]));
    expect(values).not.toContain("http://localhost:3100");
    expect(values).not.toContain("hourglass");
  });
});

describe("knownSecrets", () => {
  it("loads every gitignored .env file, every value of .env.personas, and PERSONA_PASSWORD from the environment, never .env.example", () => {
    const dir = envDir({
      ".env.testing": "POSTGRES_PASSWORD=testing-pg-pass\nAPP_PORT=3100\n",
      ".env.production": "BETTER_AUTH_SECRET=prod-auth-secret\n",
      ".env.personas": "PERSONA_PASSWORD=persona-file-pass\nOTHER=persona-extra\n",
      ".env.example": "POSTGRES_PASSWORD=example-placeholder\n",
      "notenv.txt": "POSTGRES_PASSWORD=not-loaded\n",
    });
    const secrets = knownSecrets(dir, { PERSONA_PASSWORD: "persona-env-pass" });
    expect(secrets.sort()).toEqual(["persona-env-pass", "persona-extra", "persona-file-pass", "prod-auth-secret", "testing-pg-pass"]);
  });

  it("scrubs a known secret wherever it shows up in the output, plain page text included", () => {
    const dir = envDir({ ".env.testing": "BETTER_AUTH_SECRET=leaked-auth-secret-xyz\n" });
    const line = toJson({ ok: true, command: "snapshot", aria: "- paragraph: the key is leaked-auth-secret-xyz, ok" }, knownSecrets(dir, {}));
    expect(line).not.toContain("leaked-auth-secret-xyz");
    expect(JSON.parse(line).aria).toBe("- paragraph: the key is ***, ok");
  });
});
