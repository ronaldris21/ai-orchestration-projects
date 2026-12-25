import { describe, expect, it } from "vitest";
import { findPeople } from "./team-list";

const people = [
  { name: "Ada Admin", email: "ada@acme.test" },
  { name: "Tomás Rivera", email: "tom@globex.test" },
];

describe("findPeople", () => {
  it("matches part of a name or of an email, ignoring case", () => {
    expect(findPeople(people, "  RIVE ").map((p) => p.name)).toEqual(["Tomás Rivera"]);
    expect(findPeople(people, "@acme").map((p) => p.name)).toEqual(["Ada Admin"]);
  });

  it("keeps everyone for an empty query and no one for a stranger", () => {
    expect(findPeople(people, " ")).toHaveLength(2);
    expect(findPeople(people, "zzz")).toEqual([]);
  });
});
