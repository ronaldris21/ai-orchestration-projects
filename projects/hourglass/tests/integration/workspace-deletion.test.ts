// CLK-445: the owner deletes a workspace. Nothing is removed here: one date hides it at once, and the purge (CLK-444)
// removes it once that has passed. Everything a refusal must leave alone is compared whole.
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, inject, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type { WorkspaceRole } from "@/db/schema";
import { DEFAULT_PREFERENCES } from "@/lib/format/preferences";
import type { Context } from "@/server/context";
import { renameWorkspace } from "@/server/members";
import { createWorkspace, listMemberships } from "@/server/workspaces";
import { whileHeld } from "./helpers/barrier";

process.env.DATABASE_URL = inject("databaseUrl");

const current = vi.hoisted(() => ({ ctx: null as Context | null }));
vi.mock("@/server/context", () => ({ getContext: async () => current.ctx }));

const { deleteWorkspace, workspaceContents } = await import("@/server/workspace-deletion");
const { deleteWorkspaceAction } = await import("@/app/(app)/settings/workspace-actions");

const sql = postgres(inject("databaseUrl"), { max: 4, onnotice: () => {} });
const db = drizzle(sql, { schema });
const { clients, projects, timeEntries, user, workspaceMembers, workspaces } = schema;
afterAll(() => sql.end());

const DAY = 24 * 60 * 60 * 1000;
const NAME = "Doomed Co";
const FORBIDDEN = { ok: false, code: "forbidden", error: "Only the owner can delete a workspace." };
const WRONG_NAME = { ok: false, code: "name", error: "That is not the workspace's name." };

const person = async (name: string) => (await db.insert(user).values({ id: crypto.randomUUID(), name, email: `${crypto.randomUUID()}@example.test` }).returning())[0]!.id;
const as = (userId: string, role: WorkspaceRole, workspaceId = doomed, name = NAME): Context => ({
  user: { id: userId, name: "Someone", email: "someone@example.test", timezone: "UTC", prefs: DEFAULT_PREFERENCES },
  workspace: { id: workspaceId, name },
  role,
  sessionId: "s",
});

let doomed: string;
let kept: string;
let people: { owner: string; admin: string; member: string };
beforeEach(async () => {
  people = { owner: await person("Owner"), admin: await person("Admin"), member: await person("Member") };
  doomed = await createWorkspace(db, people.owner, NAME);
  kept = await createWorkspace(db, people.owner, "Kept Co");
  await db.insert(workspaceMembers).values([
    { workspaceId: doomed, userId: people.admin, role: "admin" },
    { workspaceId: doomed, userId: people.member, role: "member" },
    { workspaceId: kept, userId: people.member, role: "member" },
  ]);
});

const lines: string[] = [];
const remove = (ctx: Context, input = { workspaceId: doomed, name: NAME }) => deleteWorkspace(db, ctx, input, (line) => void lines.push(line));
beforeEach(() => void lines.splice(0));

/** Both workspaces, their people and their time, as they are stored. */
const state = async () => {
  const both = [doomed, kept];
  return {
    workspaces: [...(await sql`select * from workspaces where id in ${sql(both)} order by id`)],
    members: [...(await sql`select * from workspace_members where workspace_id in ${sql(both)} order by workspace_id, user_id`)],
    entries: [...(await sql`select * from time_entries where workspace_id in ${sql(both)} order by id`)],
  };
};
const purgeAt = async (id: string) => (await db.select().from(workspaces).where(eq(workspaces.id, id)))[0]!.purgeAt;
const running = async (workspaceId: string, userId: string, startedAt: Date) => (await db.insert(timeEntries).values({ workspaceId, userId, startedAt }).returning())[0]!.id;
const entry = async (id: string) => (await db.select().from(timeEntries).where(eq(timeEntries.id, id)))[0]!;
/** `ms` ago, to the whole second, as the app stores a start. */
const ago = (ms: number) => new Date(Math.floor((Date.now() - ms) / 1000) * 1000);
const seen = async (userId: string) => (await listMemberships(db, userId)).map((m) => m.workspace.id);

describe("the owner", () => {
  it("hides the workspace from everyone at once, for 14 days, and touches no other workspace", async () => {
    await running(kept, people.member, ago(60_000));
    const before = await state();
    const from = Date.now();
    expect(await remove(as(people.owner, "owner"))).toEqual({ ok: true });
    const at = (await purgeAt(doomed))!.getTime();
    expect(at).toBeGreaterThan(from + 14 * DAY - 60_000);
    expect(at).toBeLessThan(Date.now() + 14 * DAY + 60_000);

    expect(await seen(people.owner)).toEqual([kept]);
    expect(await seen(people.admin)).toEqual([]);
    expect(await seen(people.member)).toEqual([kept]);

    const after = await state();
    expect(after.members).toEqual(before.members);
    expect(after.entries).toEqual(before.entries);
    expect(after.workspaces.filter((w) => w.id === kept)).toEqual(before.workspaces.filter((w) => w.id === kept));
  });

  it("leaves one log line, with the workspace's id and no name", async () => {
    await remove(as(people.owner, "owner"));
    expect(lines.map((l) => JSON.parse(l) as unknown)).toEqual([{ level: "info", evt: "workspace_deleted", time: expect.any(String) as string, workspaceId: doomed, app: { version: expect.any(String) as string, env: expect.any(String) as string } }]);
    expect(lines[0]).not.toContain(people.owner);
  });

  it("may leave spaces around the name", async () => {
    expect(await remove(as(people.owner, "owner"), { workspaceId: doomed, name: `  ${NAME} ` })).toEqual({ ok: true });
  });

  it("asks twice: the second changes nothing, not even the date", async () => {
    await remove(as(people.owner, "owner"));
    const before = await state();
    expect(await remove(as(people.owner, "owner"))).toEqual(FORBIDDEN);
    expect(await state()).toEqual(before);
    expect(lines).toHaveLength(1);
  });

  it("asks twice at the same moment: one of them deletes it", async () => {
    const answers = await Promise.all([remove(as(people.owner, "owner")), remove(as(people.owner, "owner"))]);
    expect(answers.filter((a) => a.ok)).toHaveLength(1);
    expect(answers).toContainEqual(FORBIDDEN);
    expect(lines).toHaveLength(1);
  });
});

describe("a refusal changes nothing", () => {
  const refused = async (answer: unknown, ctx: Context, input?: { workspaceId: string; name: string }) => {
    await running(doomed, people.admin, ago(60_000));
    const before = await state();
    expect(await remove(ctx, input)).toEqual(answer);
    expect(await state()).toEqual(before);
    expect(lines).toEqual([]);
  };

  it("an admin", () => refused(FORBIDDEN, as(people.admin, "admin")));
  it("a member", () => refused(FORBIDDEN, as(people.member, "member")));
  it("someone who is in no way part of it", async () => refused(FORBIDDEN, as(await person("Stranger"), "owner")));

  it.each(["admin", "member"] as const)("a former owner, now %s, whose request still says owner", async (role) => {
    await sql`update workspace_members set role = ${role} where workspace_id = ${doomed} and user_id = ${people.owner}`;
    await refused(FORBIDDEN, as(people.owner, "owner"));
  });

  it("an admin here who owns another workspace", async () => {
    await createWorkspace(db, people.admin, "Mine Co");
    await refused(FORBIDDEN, as(people.admin, "admin"));
  });

  it("a page of another workspace, also when both have the same name", async () => {
    await sql`update workspaces set name = ${NAME} where id = ${kept}`;
    await refused(
      { ok: false, code: "conflict", error: `You're now in ${NAME}, so nothing was deleted. Reload the page.` },
      as(people.owner, "owner", kept),
      { workspaceId: doomed, name: NAME },
    );
  });

  it.each(["", "doomed co", "Doomed", "Doomed Co.", "Kept Co"])("a wrong name: %j", (name) => refused(WRONG_NAME, as(people.owner, "owner"), { workspaceId: doomed, name }));

  it("the old name, once it was renamed", async () => {
    await sql`update workspaces set name = 'Renamed Co' where id = ${doomed}`;
    await refused(WRONG_NAME, as(people.owner, "owner"));
  });
});

describe("the role that counts is the one held once the locks are ours", () => {
  it("an owner who is replaced while the request waits for the workspace", async () => {
    const answer = await whileHeld(
      sql,
      (tx) => tx`select 1 from workspaces where id = ${doomed} for no key update`,
      () => remove(as(people.owner, "owner")),
      async (_pid, holder) => {
        await holder`update workspace_members set role = 'admin' where workspace_id = ${doomed} and user_id = ${people.owner}`;
        await holder`update workspace_members set role = 'owner' where workspace_id = ${doomed} and user_id = ${people.admin}`;
      },
    );
    expect(answer).toEqual(FORBIDDEN);
    expect(await purgeAt(doomed)).toBeNull();
  });

  it("an owner whose replacement is not committed yet", async () => {
    const answer = await whileHeld(
      sql,
      (tx) => tx`update workspace_members set role = 'admin' where workspace_id = ${doomed} and user_id = ${people.owner}`,
      () => remove(as(people.owner, "owner")),
    );
    expect(answer).toEqual(FORBIDDEN);
    expect(await purgeAt(doomed)).toBeNull();
  });
});

describe("a change of its settings that waits behind the deletion", () => {
  it("is not saved: a rename", async () => {
    const answer = await whileHeld(
      sql,
      (tx) => tx`update workspaces set purge_at = now() + interval '14 days' where id = ${doomed}`,
      () => renameWorkspace(db, as(people.owner, "owner"), "Renamed Co"),
    );
    expect(answer).toEqual({ ok: false, error: "Only owners and admins can change workspace settings." });
    expect((await state()).workspaces.find((w) => w.id === doomed)).toMatchObject({ name: NAME });
  });
});

describe("timers that run in it", () => {
  it("stop now with a valid length, and a timer in another workspace runs on", async () => {
    const [mine, other] = [await running(doomed, people.admin, ago(90_000)), await running(kept, people.member, ago(90_000))];
    expect(await remove(as(people.owner, "owner"))).toEqual({ ok: true });
    const stopped = await entry(mine);
    expect(stopped.durationSeconds).toBeGreaterThanOrEqual(90);
    expect(stopped.durationSeconds).toBeLessThan(150);
    expect(stopped.endedAt!.getTime() - stopped.startedAt.getTime()).toBe(stopped.durationSeconds! * 1000);
    expect((await entry(other)).endedAt).toBeNull();
  });

  it("end at 999 hours when they started before that", async () => {
    const id = await running(doomed, people.admin, ago(50 * DAY));
    expect(await remove(as(people.owner, "owner"))).toEqual({ ok: true });
    expect((await entry(id)).durationSeconds).toBe(999 * 3600);
  });

  it("never keep the workspace from being deleted: one that starts later than now runs on", async () => {
    const id = await running(doomed, people.admin, ago(-DAY));
    expect(await remove(as(people.owner, "owner"))).toEqual({ ok: true });
    expect((await entry(id)).endedAt).toBeNull();
    expect(await purgeAt(doomed)).not.toBeNull();
  });

  it("nor does one that is being started at the same moment", async () => {
    await sql.begin(async (tx) => {
      await tx`insert into time_entries (workspace_id, user_id, started_at) values (${doomed}, ${people.admin}, date_trunc('second', now()))`;
      expect(await remove(as(people.owner, "owner"))).toEqual({ ok: true });
    });
    expect(await purgeAt(doomed)).not.toBeNull();
  });
});

describe("what would go", () => {
  const counted = async (ctx: Parameters<typeof workspaceContents>[1]) => {
    const found = await workspaceContents(db, ctx);
    return found && { members: found.members, ...Object.fromEntries(found.held.map((h) => [h.many, h.count])) };
  };

  it("is counted for the owner, in this workspace only", async () => {
    await db.insert(clients).values([{ workspaceId: doomed, name: "c" }, { workspaceId: kept, name: "c" }]);
    await db.insert(projects).values([{ workspaceId: doomed, name: "p1", color: "#112233" }, { workspaceId: doomed, name: "p2", color: "#112233" }]);
    await running(doomed, people.admin, ago(60_000));
    expect(await counted(as(people.owner, "owner"))).toEqual({ members: 3, "time entries": 1, projects: 2, clients: 1 });
    expect(await counted(as(people.owner, "owner", kept))).toEqual({ members: 2, "time entries": 0, projects: 0, clients: 1 });
  });

  it("is told to nobody else", async () => {
    expect(await workspaceContents(db, as(people.admin, "admin"))).toBeNull();
    expect(await workspaceContents(db, as(people.member, "member"))).toBeNull();
    expect(await workspaceContents(db, as(await person("Stranger"), "owner"))).toBeNull();
  });
});

describe("the action", () => {
  beforeEach(() => void (current.ctx = as(people.owner, "owner")));

  it.each([undefined, null, "x", {}, { name: NAME }, { workspaceId: 1, name: NAME }, { workspaceId: "w".repeat(37), name: NAME }])("refuses %j", async (input) => {
    expect(await deleteWorkspaceAction(input)).toMatchObject({ ok: false });
    expect(await purgeAt(doomed)).toBeNull();
  });

  it("refuses a field it does not know, and a name that is too long or holds a control character", async () => {
    expect(await deleteWorkspaceAction({ workspaceId: doomed, name: NAME, role: "owner" })).toEqual(WRONG_NAME);
    for (const name of ["x".repeat(81), `${NAME}\u0000`]) expect(await deleteWorkspaceAction({ workspaceId: doomed, name })).toEqual(WRONG_NAME);
    expect(await purgeAt(doomed)).toBeNull();
  });

  it("deletes the workspace of the session", async () => {
    const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    try {
      expect(await deleteWorkspaceAction({ workspaceId: doomed, name: NAME })).toEqual({ ok: true });
      expect(stderr.mock.calls.map(([l]) => String(l)).join("")).toContain('"evt":"workspace_deleted"');
    } finally {
      stderr.mockRestore();
    }
    expect(await purgeAt(doomed)).not.toBeNull();
    expect(await purgeAt(kept)).toBeNull();
  });
});
