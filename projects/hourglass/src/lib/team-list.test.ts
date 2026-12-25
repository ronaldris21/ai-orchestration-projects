import { describe, expect, it } from "vitest";
import { findPeople, invitesThatStop, teamTab } from "./team-list";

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

  it("searches rows that have only an email, such as invites", () => {
    expect(findPeople([{ email: "new@acme.test" }, { email: "old@globex.test" }], "acme")).toEqual([{ email: "new@acme.test" }]);
  });
});

describe("teamTab", () => {
  it("opens the invites for a manager who asks for them", () => {
    expect(teamTab("invites", true)).toBe("invites");
  });

  it("opens the members for anyone who may not manage the team", () => {
    expect(teamTab("invites", false)).toBe("members");
  });

  it("opens the members for no tab, a made-up one or a repeated one", () => {
    for (const value of [undefined, "", "Invites", ["invites", "invites"]]) expect(teamTab(value, true)).toBe("members");
  });
});

describe("invitesThatStop", () => {
  it("says nothing when no invite stops", () => {
    expect(invitesThatStop(0, "you")).toBe("");
  });

  it("counts one and many, for the person asked about or for yourself", () => {
    expect(invitesThatStop(1, "you")).toBe(" 1 pending invite you sent stops working until an owner or admin keeps it.");
    expect(invitesThatStop(2, "they")).toBe(" 2 pending invites they sent stop working until an owner or admin keeps them.");
  });
});
