import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, describe, expect, inject, it } from "vitest";
import * as schema from "@/db/schema";
import { createWorkspace, listMemberships, resolveMembership } from "@/server/workspaces";

const sql = postgres(inject("databaseUrl"), { max: 2, onnotice: () => {} });
const db = drizzle(sql, { schema });

afterAll(async () => {
  await sql.end();
});

async function makeUser(label: string) {
  const id = crypto.randomUUID();
  await db.insert(schema.user).values({ id, name: label, email: `${label}-${id}@example.test` });
  return id;
}

describe("workspace resolution", () => {
  it("creates a workspace with the creator as owner", async () => {
    const u = await makeUser("owner");
    const wsId = await createWorkspace(db, u, "Acme");
    expect(await listMemberships(db, u)).toEqual([{ workspace: { id: wsId, name: "Acme" }, role: "owner" }]);
  });

  it("honours the session's active workspace only while the user is a member of it", async () => {
    const a = await makeUser("a");
    const b = await makeUser("b");
    const aWs = await createWorkspace(db, a, "A first");
    const aWs2 = await createWorkspace(db, a, "A second");
    const bWs = await createWorkspace(db, b, "B only");

    expect((await resolveMembership(db, a, aWs2))?.workspace.id).toBe(aWs2);
    // Pointing the active workspace at someone else's workspace falls back to the user's own oldest one.
    expect((await resolveMembership(db, a, bWs))?.workspace.id).toBe(aWs);
    expect((await resolveMembership(db, a, "not-a-uuid"))?.workspace.id).toBe(aWs);
    expect(await resolveMembership(db, await makeUser("loner"), null)).toBeNull();
  });
});
