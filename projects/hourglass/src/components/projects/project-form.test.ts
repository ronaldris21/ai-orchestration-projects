import { describe, expect, it } from "vitest";
import { PROJECT_COLORS } from "@/lib/project-colors";
import { COLOR_NAMES, emptyProjectForm, validateProjectForm } from "./project-form";

const CLIENT = "6f1c2a3b-0000-4000-8000-000000000001";

describe("validateProjectForm", () => {
  it("defaults to no client, the first palette color and billable on", () => {
    expect(emptyProjectForm()).toEqual({ name: "", clientId: "", color: PROJECT_COLORS[0], billableByDefault: true });
  });

  it("requires a name and normalises whitespace", () => {
    expect(validateProjectForm({ ...emptyProjectForm(), name: "   " }, [])).toMatchObject({ ok: false, field: "name" });
    expect(validateProjectForm({ ...emptyProjectForm(), name: "  Website   redesign " }, [])).toEqual({
      ok: true,
      value: { name: "Website redesign", clientId: null, color: PROJECT_COLORS[0], billableByDefault: true },
    });
  });

  it("rejects names over 100 characters", () => {
    expect(validateProjectForm({ ...emptyProjectForm(), name: "x".repeat(101) }, [])).toMatchObject({ ok: false, field: "name" });
  });

  it("accepts only clients offered in the select, or no client", () => {
    expect(validateProjectForm({ ...emptyProjectForm(), name: "A", clientId: CLIENT }, [CLIENT])).toMatchObject({ ok: true, value: { clientId: CLIENT } });
    expect(validateProjectForm({ ...emptyProjectForm(), name: "A", clientId: "someone-else" }, [CLIENT])).toMatchObject({ ok: false, field: "client" });
  });

  it("accepts palette colors in any case and nothing else", () => {
    expect(validateProjectForm({ ...emptyProjectForm(), name: "A", color: "#DC2626" }, [])).toMatchObject({ ok: true, value: { color: "#dc2626" } });
    expect(validateProjectForm({ ...emptyProjectForm(), name: "A", color: "#123456" }, [])).toMatchObject({ ok: false, field: "color" });
  });

  it("names every palette color", () => {
    expect(Object.keys(COLOR_NAMES).sort()).toEqual([...PROJECT_COLORS].sort());
  });
});
