import { describe, expect, it } from "vitest";
import { refViolation } from "./entry-refs";

/** How Drizzle hands on a refusal of Postgres: its own error, with the driver's as the cause. */
const refused = (code: string, constraint_name: string) => Object.assign(new Error("Failed query"), { cause: { code, constraint_name } });

describe("refViolation", () => {
  // A project deleted between the check and the write breaks both keys, and Postgres names the one it checks first (CLK-135).
  it.each(["time_entries_project_id_projects_id_fk", "time_entries_project_fk"])("gives 'Project not found.' for %s", (constraint) => {
    expect(refViolation(refused("23503", constraint))).toEqual({ field: "projectId", message: "Project not found." });
  });

  it("gives 'Tag not found.' for the tag's key", () => {
    expect(refViolation(refused("23503", "time_entry_tags_tag_fk"))).toEqual({ field: "tagIds", message: "Tag not found." });
  });

  it("gives nothing for another constraint, another code or no error", () => {
    expect(refViolation(refused("23503", "time_entries_user_id_user_id_fk"))).toBeNull();
    expect(refViolation(refused("23514", "time_entries_project_fk"))).toBeNull();
    expect(refViolation(null)).toBeNull();
  });
});
