import { describe, expect, it } from "vitest";
import { activeNavItem, type NavSection } from "./nav";

const sections: NavSection[] = [
  { items: [{ label: "Home", href: "/home", icon: null }] },
  { title: "More", items: [{ label: "Docs", href: "/docs", icon: null }, { label: "Docs admin", href: "/docs/admin", icon: null }] },
];

describe("activeNavItem", () => {
  it("matches an exact route and routes nested under it", () => {
    expect(activeNavItem(sections, "/home")?.label).toBe("Home");
    expect(activeNavItem(sections, "/docs/42")?.label).toBe("Docs");
  });

  it("prefers the longest matching href", () => {
    expect(activeNavItem(sections, "/docs/admin/users")?.label).toBe("Docs admin");
  });

  it("ignores a route that only shares a prefix, and the root", () => {
    expect(activeNavItem(sections, "/homework")).toBeUndefined();
    expect(activeNavItem(sections, "/")).toBeUndefined();
  });
});
