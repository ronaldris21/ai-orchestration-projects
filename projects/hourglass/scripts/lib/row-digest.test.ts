import { describe, expect, it } from "vitest";
import { digestProblems, type RowDigests } from "./row-digest";

const d = (tables: Record<string, Record<string, number>>): RowDigests =>
  Object.fromEntries(Object.entries(tables).map(([t, rows]) => [t, new Map(Object.entries(rows))]));

const A = "a".repeat(32);
const B = "b".repeat(32);
const C = "c".repeat(32);
const D = "d".repeat(32);
const before = d({ "public.user": { [A]: 1, [B]: 1 }, "public.tags": {} });

describe("digestProblems", () => {
  it("passes pure additions whose count matches `inserted`", () => {
    const after = d({ "public.user": { [A]: 1, [B]: 1, [C]: 1 }, "public.tags": { [D]: 2 } });
    expect(digestProblems(before, after, { mode: "superset", inserted: { "public.user": 1, "public.tags": 2 } })).toEqual([]);
  });

  it("flags an updated row in superset mode", () => {
    const after = d({ "public.user": { [A]: 1, [C]: 1 }, "public.tags": {} });
    expect(digestProblems(before, after, { mode: "superset" })).toEqual(["public.user: 1 existing row changed or removed"]);
  });

  it("flags a deleted row that an insert hides (the count still rises)", () => {
    const after = d({ "public.user": { [A]: 1, [C]: 1, [D]: 1 }, "public.tags": {} });
    expect(digestProblems(before, after, { mode: "superset", inserted: { "public.user": 2 } })).toEqual(["public.user: 1 existing row changed or removed"]);
  });

  it("flags a lost duplicate (multiplicity matters)", () => {
    const dup = d({ "public.tags": { [A]: 2 } });
    expect(digestProblems(dup, d({ "public.tags": { [A]: 1 } }), { mode: "superset" })).toEqual(["public.tags: 1 existing row changed or removed"]);
  });

  it("flags an extra row in equal mode and a wrong inserted count in superset mode", () => {
    const after = d({ "public.user": { [A]: 1, [B]: 1, [C]: 1 }, "public.tags": {} });
    expect(digestProblems(before, after, { mode: "equal" })).toEqual(["public.user: +1 rows (expected +0)"]);
    expect(digestProblems(before, after, { mode: "superset", inserted: { "public.user": 2 } })).toEqual(["public.user: +1 rows (expected +2)"]);
  });

  it("flags a table that appeared with rows and one that vanished", () => {
    expect(digestProblems(before, d({ "public.user": { [A]: 1, [B]: 1 }, "public.tags": {}, "public.extra": { [C]: 1 } }), { mode: "equal" })).toEqual(["public.extra: +1 rows (expected +0)"]);
    expect(digestProblems(before, d({ "public.user": { [A]: 1, [B]: 1 } }), { mode: "equal" })).toEqual([]);
  });

  it("never prints a digest or a row value", () => {
    const secret = "planted-row-value";
    const out = digestProblems(d({ "public.user": { [A]: 1 } }), d({ "public.user": { [secret]: 1, [C]: 3 } }), { mode: "superset", inserted: { "public.user": 1 } }).join("\n");
    expect(out).not.toMatch(/[0-9a-f]{32}/);
    expect(out).not.toContain(secret);
    expect(out).toMatch(/public\.user/);
  });
});
