import { describe, expect, it } from "vitest";
import { activeNavItem } from "@/components/shell/nav";
import { NAV_SECTIONS } from "./navigation";

const items = NAV_SECTIONS.flatMap((s) => s.items);

describe("sidebar navigation", () => {
  it("lists the ten sections in the product's order", () => {
    expect(items.map((i) => i.label)).toEqual([
      "Time tracker",
      "Timesheet",
      "Calendar",
      "My week",
      "Reports",
      "Projects",
      "Clients",
      "Tags",
      "Team",
      "Settings",
    ]);
  });

  it("marks the matching item active, including nested routes", () => {
    expect(activeNavItem(NAV_SECTIONS, "/reports")?.label).toBe("Reports");
    expect(activeNavItem(NAV_SECTIONS, "/projects/123/edit")?.label).toBe("Projects");
  });

  it("does not match a route that only shares a prefix", () => {
    expect(activeNavItem(NAV_SECTIONS, "/tagsxyz")).toBeUndefined();
    expect(activeNavItem(NAV_SECTIONS, "/")).toBeUndefined();
  });
});
