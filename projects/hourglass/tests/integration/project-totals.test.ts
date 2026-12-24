import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { Role } from "@/server/catalog-common";

const url = inject("databaseUrl");
process.env.DATABASE_URL = url;

// Imported after DATABASE_URL is set: the module's pooled client reads it on first use.
const { trackedSecondsByProject } = await import("@/server/projects");

const sql = postgres(url, { max: 2, onnotice: () => {} });
const run = `totals-${Date.now()}`;

async function newWorkspace(name: string): Promise<string> {
  const [row] = await sql<{ id: string }[]>`insert into workspaces (name) values (${name}) returning id`;
  return row!.id;
}

async function newUser(name: string): Promise<string> {
  const id = `${run}-${name}`;
  await sql`insert into "user" (id, name, email, email_verified) values (${id}, ${name}, ${`${id}@example.test`}, true)`;
  return id;
}

async function newProject(workspaceId: string, name: string): Promise<string> {
  const [row] = await sql<{ id: string }[]>`insert into projects (workspace_id, name, color) values (${workspaceId}, ${name}, '#2563eb') returning id`;
  return row!.id;
}

/** A stopped entry of `seconds`, or a running timer when `seconds` is null. */
async function entry(workspaceId: string, userId: string, projectId: string, seconds: number | null) {
  const start = new Date("2026-03-09T09:00:00Z");
  const end = seconds === null ? null : new Date(start.getTime() + seconds * 1000);
  await sql`insert into time_entries (workspace_id, user_id, project_id, started_at, ended_at, duration_seconds)
    values (${workspaceId}, ${userId}, ${projectId}, ${start}, ${end}, ${seconds})`;
}

let workspace: string;
let owner: string;
let member: string;
let shared: string;
let ownerOnly: string;
let untouched: string;
let foreign: string;

beforeAll(async () => {
  workspace = await newWorkspace(`${run}-a`);
  const other = await newWorkspace(`${run}-b`);
  owner = await newUser("owner");
  member = await newUser("member");
  shared = await newProject(workspace, "Shared");
  ownerOnly = await newProject(workspace, "Owner only");
  untouched = await newProject(workspace, "Untouched");
  foreign = await newProject(other, "Elsewhere");
  await entry(workspace, owner, shared, 3600);
  await entry(workspace, member, shared, 60);
  await entry(workspace, member, shared, 45);
  await entry(workspace, owner, ownerOnly, 7200);
  await entry(workspace, member, ownerOnly, null);
  await entry(other, member, foreign, 500);
});

afterAll(async () => {
  await sql.end();
});

const as = (userId: string, role: Role) => ({ workspace: { id: workspace }, role, user: { id: userId } });

describe("tracked time per project", () => {
  it.each<Role>(["owner", "admin"])("adds up the whole workspace for the %s", async (role) => {
    const totals = await trackedSecondsByProject(as(owner, role));
    expect(Object.fromEntries(totals)).toEqual({ [shared]: 3705, [ownerOnly]: 7200 });
  });

  it("adds up only a member's own stopped time", async () => {
    const totals = await trackedSecondsByProject(as(member, "member"));
    expect(Object.fromEntries(totals)).toEqual({ [shared]: 105 });
  });

  it("leaves out running timers, projects without time and other workspaces", async () => {
    const totals = await trackedSecondsByProject(as(owner, "owner"));
    expect(totals.has(untouched)).toBe(false);
    expect(totals.has(foreign)).toBe(false);
  });
});
