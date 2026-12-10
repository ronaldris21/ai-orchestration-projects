import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

const url = inject("databaseUrl");
process.env.DATABASE_URL = url;

const { loadPickerCatalog } = await import("@/server/picker-catalog");

const sql = postgres(url, { max: 2, onnotice: () => {} });
afterAll(async () => {
  await sql.end();
});

let mine: string;
let other: string;

async function workspace(name: string): Promise<string> {
  const [row] = await sql<{ id: string }[]>`insert into workspaces (name) values (${name}) returning id`;
  return row!.id;
}

beforeAll(async () => {
  mine = await workspace("Picker catalog A");
  other = await workspace("Picker catalog B");
  const [client] = await sql<{ id: string }[]>`insert into clients (workspace_id, name) values (${mine}, 'Northwind') returning id`;
  await sql`
    insert into projects (workspace_id, client_id, name, color, billable_by_default, archived_at) values
      (${mine}, ${client!.id}, 'Website redesign', '#16a34a', true, null),
      (${mine}, null, 'Internal admin', '#ea580c', false, null),
      (${mine}, null, 'Old retainer', '#2563eb', true, now()),
      (${other}, null, 'Someone else''s project', '#2563eb', true, null)`;
  await sql`
    insert into tags (workspace_id, name, archived_at) values
      (${mine}, 'Urgent', null), (${mine}, 'Retired', now()), (${other}, 'Someone else''s tag', null)`;
});

describe("loadPickerCatalog", () => {
  it("offers the workspace's active projects with their client, and its active tags", async () => {
    const catalog = await loadPickerCatalog({ workspace: { id: mine }, role: "owner" });
    expect(catalog.projects.map((p) => [p.name, p.clientName, p.billableByDefault, p.color])).toEqual([
      ["Internal admin", null, false, "#ea580c"],
      ["Website redesign", "Northwind", true, "#16a34a"],
    ]);
    expect(catalog.tags.map((t) => t.name)).toEqual(["Urgent"]);
  });

  it("lets owners and admins create projects, not members", async () => {
    const can = async (role: "owner" | "admin" | "member") => (await loadPickerCatalog({ workspace: { id: mine }, role })).canCreateProject;
    expect([await can("owner"), await can("admin"), await can("member")]).toEqual([true, true, false]);
  });
});
