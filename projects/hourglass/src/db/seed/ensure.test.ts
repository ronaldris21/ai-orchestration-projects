import { describe, expect, it } from "vitest";
import { classifySeedFailure, decideWorkspace, seedSummary, SeedError } from "./ensure";
import { generateWorkspace } from "./generate";
import { BRIGHTLINE_STUDIO } from "./specs";

const gen = generateWorkspace(BRIGHTLINE_STUDIO, { seed: "t", now: new Date("2026-12-09T15:00:00Z") });
const none = { workspaceExists: false, takenEmails: new Set<string>(), takenUserIds: new Set<string>() };

describe("decideWorkspace", () => {
  it("creates when nothing exists", () => {
    expect(decideWorkspace(gen, none)).toEqual({ kind: "create" });
  });
  it("skips a workspace whose id exists, even when its emails are taken too", () => {
    expect(decideWorkspace(gen, { ...none, workspaceExists: true, takenEmails: new Set(["x@y.test"]) })).toEqual({ kind: "skip" });
  });
  it("blocks on a taken email or a taken user id, with a reason that names counts only", () => {
    const a = decideWorkspace(gen, { ...none, takenEmails: new Set(["owner@brightline.test"]) });
    const b = decideWorkspace(gen, { ...none, takenUserIds: new Set([gen.users[0]?.id ?? ""]) });
    for (const r of [a, b]) {
      expect(r.kind).toBe("blocked");
      expect(JSON.stringify(r)).not.toMatch(/brightline\.test|[0-9a-f]{32}/);
    }
  });
});

describe("classifySeedFailure", () => {
  const pg = (code: string, constraint_name: string, table_name: string) => Object.assign(new Error("driver text with params: secret-hash"), { code, constraint_name, table_name });
  it("treats a duplicate user email as blocked, also when wrapped in a driver error", () => {
    expect(classifySeedFailure(pg("23505", "user_email_unique", "user"))).toBe("blocked");
    expect(classifySeedFailure(Object.assign(new Error("Failed query: insert ..."), { cause: pg("23505", "user_email_unique", "user") }))).toBe("blocked");
  });
  it("reduces any other failure to sqlstate, constraint and table", () => {
    expect(classifySeedFailure(Object.assign(new Error("Failed query"), { cause: pg("23505", "account_pkey", "account") }))).toEqual({ sqlstate: "23505", constraint: "account_pkey", table: "account" });
  });
  it("never lets driver text into the result", () => {
    expect(classifySeedFailure(new Error("connect ECONNREFUSED 10.0.0.1:5432 password=hunter2"))).toEqual({ sqlstate: "unknown", constraint: "unknown", table: "unknown" });
    expect(classifySeedFailure(pg("23505", "weird constraint; drop table", "t"))).toEqual({ sqlstate: "23505", constraint: "unknown", table: "t" });
  });
});

describe("SeedError and seedSummary", () => {
  it("is an Error with its own name", () => {
    expect(new SeedError("seed failed in x")).toMatchObject({ name: "SeedError", message: "seed failed in x" });
  });
  it("summarizes outcomes in one line without row values", () => {
    const line = seedSummary({
      outcomes: [
        { key: "a", result: "created", inserted: { user: 2 } },
        { key: "b", result: "skipped", inserted: {} },
        { key: "c", result: "blocked", reason: "1 login email already exists", inserted: {} },
      ],
      inserted: { "public.user": 2 },
    });
    expect(line).toBe("seed: 1 created (a), 1 skipped (b), 1 blocked (c)");
  });
});
