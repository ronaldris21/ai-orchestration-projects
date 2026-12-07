// Pins db-prod's effective compose block. Until CLK-101 moves production to its own Docker daemon, a plain
// `docker compose up -d` recreates db-prod whenever this block changes, with no backup. The file is parsed in-process
// (anchors and merge keys resolved by `yaml`): no `docker compose config`, no daemon, no env file.
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseDocument } from "yaml";

type Obj = Record<string, unknown>;

const INFRA = new URL("../../infra/", import.meta.url);
const MAIN = "docker-compose.yml";

function parse(text: string): { js: Obj; problems: string[] } {
  const doc = parseDocument(text, { merge: true });
  return { js: doc.toJS() as Obj, problems: [...doc.errors, ...doc.warnings].map((e) => e.message) };
}

const load = (name: string) => parse(readFileSync(new URL(name, INFRA), "utf8"));
const services = (js: Obj) => (js.services ?? {}) as Record<string, Obj>;
const FORBIDDEN_TOP_LEVEL = ["networks", "include", "configs", "secrets"];
const COMPOSE_FILES = readdirSync(INFRA).filter((f) => /^(docker-)?compose.*\.ya?ml$/.test(f));

const X_DB = {
  image: "postgres:18-alpine",
  restart: "unless-stopped",
  healthcheck: { test: ["CMD-SHELL", "pg_isready -U $${POSTGRES_USER} -d $${POSTGRES_DB}"], interval: "5s", timeout: "3s", retries: 20 },
};
const DB_PROD = { ...X_DB, env_file: "../.env.production", ports: ["127.0.0.1:54323:5432"], volumes: ["db-prod:/var/lib/postgresql"] };
const WHY =
  "db-prod's block changed: a plain `docker compose up -d` recreates it with no backup. Move the change onto db-dev and db-test as CLK-68 did, or change this pin only with the owner's attended recreate plan.";

describe("the YAML parser the pin relies on", () => {
  it("resolves an anchor, a merge, an override and a merge list, and reports nothing", () => {
    const text = [
      "x-a: &a { image: img, restart: always, ports: [a] }",
      "x-b: &b { env: b }",
      "services:",
      "  one: { <<: *a, ports: [b] }",
      "  two: { <<: [*b, *a], env: own }",
    ].join("\n");
    const { js, problems } = parse(text);
    expect(problems).toEqual([]);
    expect(services(js).one).toEqual({ image: "img", restart: "always", ports: ["b"] });
    expect(services(js).two).toEqual({ env: "own", image: "img", restart: "always", ports: ["a"] });
    expect(Object.keys(services(js).one!)).not.toContain("<<");
  });

  it("reports a tag it does not know (a compose-only tag forces a look at the pin)", () => {
    expect(parse("services:\n  a: { image: !reset x }\n").problems).not.toEqual([]);
  });
});

describe("infra/docker-compose.yml", () => {
  const { js, problems } = load(MAIN);

  it("parses with no errors or warnings", () => expect(problems).toEqual([]));

  it("x-db is the shared database block", () => expect(js["x-db"]).toEqual(X_DB));

  it("db-prod's merged block is exactly the pinned one", () => expect(services(js)["db-prod"], WHY).toEqual(DB_PROD));

  it("top level: project clockify, a db-prod volume with no options, no networks, include, configs or secrets", () => {
    expect(js.name).toBe("clockify");
    expect((js.volumes as Obj)["db-prod"]).toBeNull();
    for (const key of FORBIDDEN_TOP_LEVEL) expect(js, key).not.toHaveProperty(key);
  });
});

describe("every other infra compose file (they are always used together with the main file)", () => {
  const others = COMPOSE_FILES.filter((f) => f !== MAIN);

  it("finds the app-dev overlay", () => expect(others).toContain("docker-compose.app-dev.yml"));

  for (const file of others)
    describe(file, () => {
      const { js, problems } = load(file);
      it("parses with no errors or warnings", () => expect(problems).toEqual([]));
      it("keeps project clockify and adds no networks, include, configs, secrets or x-db", () => {
        if ("name" in js) expect(js.name).toBe("clockify");
        for (const key of [...FORBIDDEN_TOP_LEVEL, "x-db"]) expect(js, key).not.toHaveProperty(key);
      });
      it("does not define db-prod or a db-prod volume", () => {
        expect(services(js)).not.toHaveProperty("db-prod");
        expect(Object.keys((js.volumes ?? {}) as Obj).filter((v) => /db-prod/.test(v))).toEqual([]);
      });
    });
});
