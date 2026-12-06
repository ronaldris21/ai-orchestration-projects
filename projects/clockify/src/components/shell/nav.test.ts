import { describe, expect, it } from "vitest";
import { NAV_ITEMS, activeNavItem } from "./nav";

describe("sidebar navigation", () => {
  it("lists the eight sections in Clockify's order", () => {
    expect(NAV_ITEMS.map((i) => i.label)).toEqual([
      "Time tracker",
      "Calendar",
      "Reports",
      "Projects",
      "Clients",
      "Tags",
      "Team",
      "Settings",
    ]);
  });

  it("marks the matching item active, including nested routes", () => {
    expect(activeNavItem("/reports")?.label).toBe("Reports");
    expect(activeNavItem("/projects/123/edit")?.label).toBe("Projects");
  });

  it("does not match a route that only shares a prefix", () => {
    expect(activeNavItem("/tagsxyz")).toBeUndefined();
    expect(activeNavItem("/")).toBeUndefined();
  });
});
