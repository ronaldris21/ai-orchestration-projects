import { describe, expect, it } from "vitest";
import { loadComposeServices } from "./helpers/compose-yaml";

// CLK-71: app containers rotate their json-file logs. The db services stay unchanged until CLK-68's recreate window.
// CLK-131: the infra files are parsed in-process (anchors and merge keys resolved), never through `docker compose`.
const all = loadComposeServices().services;

describe("compose logging", () => {
  it.each(["app-test", "app-prod", "app-dev"])("%s rotates its json-file log at 10m x 5", (name) => {
    expect(all[name]?.logging).toEqual({ driver: "json-file", options: { "max-size": "10m", "max-file": "5" } });
  });

  it.each(["db-dev", "db-test", "db-prod"])("%s has no logging key (db rotation rides with CLK-68)", (name) => {
    expect(all[name]).toBeDefined();
    expect(all[name]).not.toHaveProperty("logging");
  });
});
