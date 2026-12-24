// CLK-242 item 7: the Tracked column sums stopped entries per project, all time, and a member sees only their own.
import postgres from "postgres";
import { afterAll, describe, expect, inject, it } from "vitest";
import type { Role } from "@/server/catalog-common";

const url = inject("databaseUrl");
process.env.DATABASE_URL = url;

// Imported after DATABASE_URL is set: the modules' pooled client reads it on first use.
const { trackedSecondsByProject } = await import("@/server/project-time");

const sql = postgres(url, { max: 2, onnotice: () => {} });
afterAll(() => sql.end());

async function newUser(name: string): Promise<string> {
  const id = `project-time-${name}-${crypto.randomUUID()}`;
  await sql`insert into "user" (id, name, email) values (${id}, ${name}, ${`${id}@example.test`})`;
  return id;
}

async function newWorkspace(name: string, userIds: string[]) {
  const [ws] = await sql<{ id: string }[]>`insert into workspaces (name) values (${name}) returning id`;
  for (const userId of userIds) await sql`insert into workspace_members (workspace_id, user_id, role) values (${ws!.id}, ${userId}, 'member')`;
  const [project] = await sql<{ id: string }[]>`insert into projects (workspace_id, name, color) values (${ws!.id}, 'Web', '#2563eb') returning id`;
  return { id: ws!.id, project: project!.id };
}

async function entry(workspaceId: string, userId: string, projectId: string | null, seconds: number | null, day: string) {
  const start = new Date(`${day}T09:00:00Z`);
  await sql`insert into time_entries ${sql({
    workspace_id: workspaceId,
    user_id: userId,
    project_id: projectId,
    started_at: start,
    ended_at: seconds === null ? null : new Date(start.getTime() + seconds * 1000),
    duration_seconds: seconds,
  })}`;
}

describe("trackedSecondsByProject", () => {
  it("sums stopped entries over all time for a manager, only their own for a member, and nothing from another workspace", async () => {
    const [owner, member] = [await newUser("owner"), await newUser("member")];
    const a = await newWorkspace("A", [owner, member]);
    const b = await newWorkspace("B", [owner]);
    const [quiet] = await sql<{ id: string }[]>`insert into projects (workspace_id, name, color) values (${a.id}, 'Quiet', '#2563eb') returning id`;
    await entry(a.id, owner, a.project, 3600, "2024-01-10");
    await entry(a.id, member, a.project, 600, "2026-03-10");
    await entry(a.id, member, null, 100, "2026-03-11");
    await entry(a.id, owner, a.project, null, "2026-03-12"); // still running
    await entry(b.id, owner, b.project, 50, "2026-03-13");

    const as = (role: Role, userId: string) => trackedSecondsByProject({ workspace: { id: a.id }, role, user: { id: userId } });
    expect([...(await as("owner", owner))]).toEqual([[a.project, 4200]]);
    expect([...(await as("admin", owner))]).toEqual([[a.project, 4200]]);
    expect([...(await as("member", member))]).toEqual([[a.project, 600]]);
    expect((await as("owner", owner)).has(quiet!.id)).toBe(false);
  });
});
