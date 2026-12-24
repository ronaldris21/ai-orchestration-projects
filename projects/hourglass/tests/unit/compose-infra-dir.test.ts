// CLK-131 review: `COMPOSE_INFRA_DIR` points the compose tests at a scratch copy of infra/ so a mutation can be shown to
// fail. `pnpm pipeline ci` runs every stage with CI=1 and inherits the shell, so a leftover variable there would make the
// db-prod pin and memory tests read a pristine copy and record an `ok` run for a changed infra/. The helper refuses it.
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { infraDir } from "./helpers/compose-yaml";

const REAL = fileURLToPath(new URL("../../infra/", import.meta.url));

describe("infraDir", () => {
  it("is the repo's infra/ when the variable is unset", () => {
    expect(fileURLToPath(infraDir({}))).toBe(REAL);
    expect(fileURLToPath(infraDir({ CI: "1" }))).toBe(REAL);
  });

  it("is the scratch copy when the variable is set outside CI, with one trailing slash", () => {
    expect(fileURLToPath(infraDir({ COMPOSE_INFRA_DIR: "/tmp/scratch-infra//" }))).toBe("/tmp/scratch-infra/");
  });

  it.each(["1", "true"])("refuses the variable when CI=%s", (ci) => {
    expect(() => infraDir({ COMPOSE_INFRA_DIR: "/tmp/pristine-infra", CI: ci })).toThrow(/COMPOSE_INFRA_DIR.*CI/);
  });
});
