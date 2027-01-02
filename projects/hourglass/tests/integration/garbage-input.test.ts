// CLK-49: every server action, fed the standard garbage set, answers a typed refusal and writes nothing.
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { DEFAULT_PREFERENCES } from "@/lib/format/preferences";
import type { Context } from "@/server/context";
import { listClients } from "@/server/clients";
import { listProjects } from "@/server/projects";
import { previewInviteByToken } from "@/server/signup";
import { listTags } from "@/server/tags";
import { createWorkspace } from "@/server/workspaces";
import { DATE_CASES, expectNoServerError, GARBAGE } from "./helpers/garbage-input";
import { stopRequest } from "./helpers/stop-request";

const current = vi.hoisted(() => ({ ctx: null as Context | null }));
vi.mock("@/server/context", () => ({
  getContext: async () => current.ctx,
  getSession: async () => ({ user: current.ctx!.user, sessionId: current.ctx!.sessionId, activeWorkspaceId: current.ctx!.workspace.id }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));

const sql = postgres(inject("databaseUrl"), { max: 4, onnotice: () => {} });
const db = drizzle(sql, { schema });

const account = await import("@/app/(app)/actions");
const person = await import("@/app/account/actions");
const auth = await import("@/app/(auth)/actions");
const clients = await import("@/app/(app)/clients/actions");
const projects = await import("@/app/(app)/projects/actions");
const tags = await import("@/app/(app)/tags/actions");
const timesheet = await import("@/app/(app)/timesheet/actions");
const timer = await import("@/app/(app)/tracker/actions");
const stopRoute = await import("@/app/(app)/tracker/stop/route");
const rows = await import("@/app/(app)/tracker/entry-actions");
const list = await import("@/app/(app)/tracker/entry-list-actions");
const picker = await import("@/app/(app)/tracker/picker-actions");
const settings = await import("@/app/(app)/settings/actions");
const workspaceActions = await import("@/app/(app)/settings/workspace-actions");

const ids = { user: crypto.randomUUID(), member: crypto.randomUUID(), client: "", project: "", tag: "", entry: "", running: "" };
const NOT_FOUND = { answers: ["not_found"] };
const PREFS = { week_start: "monday", date_format: "YYYY-MM-DD", time_format: "24h", duration_format: "full" };
/** Fields that are free text: a date in one is just text. */
const TEXT = { except: DATE_CASES };

beforeAll(async () => {
  process.env.DATABASE_URL = inject("databaseUrl");
  process.env.BETTER_AUTH_URL ??= "http://localhost:3000";
  await db.insert(schema.user).values([
    { id: ids.user, name: "Owner", email: `garbage-${ids.user}@example.test` },
    { id: ids.member, name: "Member", email: `garbage-${ids.member}@example.test` },
  ]);
  const workspaceId = await createWorkspace(db, ids.user, "Garbage Co");
  await db.insert(schema.workspaceMembers).values({ workspaceId, userId: ids.member, role: "member" });
  current.ctx = {
    user: { id: ids.user, name: "Owner", email: `garbage-${ids.user}@example.test`, timezone: "UTC", prefs: DEFAULT_PREFERENCES },
    workspace: { id: workspaceId, name: "Garbage Co" },
    role: "owner",
    sessionId: "s",
  };
  const [client] = await db.insert(schema.clients).values({ workspaceId, name: "Client" }).returning();
  const [project] = await db.insert(schema.projects).values({ workspaceId, name: "Project", color: "#0ea5e9" }).returning();
  const [tag] = await db.insert(schema.tags).values({ workspaceId, name: "Tag" }).returning();
  const mine = { workspaceId, userId: ids.user, createdBy: ids.user, billable: false };
  const [entry] = await db
    .insert(schema.timeEntries)
    .values({ ...mine, description: "kept", startedAt: new Date("2026-12-01T09:00:00Z"), endedAt: new Date("2026-12-01T10:00:00Z"), durationSeconds: 3600 })
    .returning();
  const [running] = await db.insert(schema.timeEntries).values({ ...mine, description: "running", startedAt: new Date(Math.floor(Date.now() / 1000) * 1000 - 60_000) }).returning();
  Object.assign(ids, { client: client!.id, project: project!.id, tag: tag!.id, entry: entry!.id, running: running!.id });
});

/** Everything the garbage could have changed. Scoped to this file's users: the other test files share the database. */
async function snapshot() {
  const people = [ids.user, ids.member];
  const memberships = await db.select().from(schema.workspaceMembers).where(inArray(schema.workspaceMembers.userId, people));
  const mine = memberships.map((m) => m.workspaceId);
  const dumps = await Promise.all([
    db.select().from(schema.user).where(inArray(schema.user.id, people)),
    db.select().from(schema.workspaces).where(inArray(schema.workspaces.id, mine)),
    db.select().from(schema.workspaceInvites).where(inArray(schema.workspaceInvites.workspaceId, mine)),
    db.select().from(schema.clients).where(inArray(schema.clients.workspaceId, mine)),
    db.select().from(schema.projects).where(inArray(schema.projects.workspaceId, mine)),
    db.select().from(schema.tags).where(inArray(schema.tags.workspaceId, mine)),
    db.select().from(schema.timeEntries).where(inArray(schema.timeEntries.workspaceId, mine)),
    db.select().from(schema.billableRates).where(inArray(schema.billableRates.workspaceId, mine)),
    db.select().from(schema.workspaceCurrencyChanges).where(inArray(schema.workspaceCurrencyChanges.workspaceId, mine)),
  ]);
  return [memberships, ...dumps].map((rows: unknown[]) => rows.map((row) => JSON.stringify(row)).sort());
}

let before: Awaited<ReturnType<typeof snapshot>>;
beforeAll(async () => {
  before = await snapshot();
});
afterAll(async () => {
  await sql.end();
});

const form = (fields: Record<string, unknown>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, typeof value === "string" ? value : new Blob([JSON.stringify(value)]));
  return data;
};

describe("time entry actions", () => {
  const START = "2026-12-02T09:00:00Z";
  const END = "2026-12-02T10:00:00Z";
  const manual = { id: undefined, description: "d", billable: false, startAt: START, endAt: END };

  it("startTimerAction", async () => {
    await expectNoServerError((g) => timer.startTimerAction(g, ids.running));
    await expectNoServerError((g) => timer.startTimerAction({ description: g, billable: false }, ids.running), { except: [...DATE_CASES, "empty"] });
    await expectNoServerError((g) => timer.startTimerAction({ description: "d", billable: g }, ids.running));
    await expectNoServerError((g) => timer.startTimerAction({ description: "d", billable: false, projectId: g }, ids.running));
    await expectNoServerError((g) => timer.startTimerAction({ description: "d", billable: false, tagIds: [g] }, ids.running));
    await expectNoServerError((g) => timer.startTimerAction({ description: "d", billable: false }, g));
    await expectNoServerError((g) => timer.startTimerAction({ description: "d", billable: false }, null, g));
  });

  it("POST /tracker/stop", async () => {
    const send = async (body: unknown) => (await stopRoute.POST(stopRequest(body))).json();
    const good = { id: ids.running, agoMs: 0, sentAt: Date.now() };
    await expectNoServerError((g) => send(g));
    await expectNoServerError((g) => send({ ...good, id: g }));
    await expectNoServerError((g) => send({ ...good, agoMs: g }), { except: ["wrong type (number)"] });
    await expectNoServerError((g) => send({ ...good, sentAt: g }), { answers: ["invalid", "late"] });
    await expectNoServerError((g) => send({ ...good, description: g }), { except: [...DATE_CASES, "empty"] });
    await expectNoServerError((g) => send({ ...good, extra: g }));
  });

  it("updateTimerAction and updateTimerStartAction", async () => {
    await expectNoServerError((g) => timer.updateTimerAction(g, { description: "x" }), NOT_FOUND);
    await expectNoServerError((g) => timer.updateTimerAction(ids.running, g));
    await expectNoServerError((g) => timer.updateTimerAction(ids.running, { description: g }), { except: [...DATE_CASES, "empty"] });
    await expectNoServerError((g) => timer.updateTimerAction(ids.running, { tags: g }));
    await expectNoServerError((g) => timer.updateTimerStartAction(g, START, true, new Date(START)), NOT_FOUND);
    await expectNoServerError((g) => timer.updateTimerStartAction(ids.running, g, true, new Date(START)));
    await expectNoServerError((g) => timer.updateTimerStartAction(ids.running, START, true, g));
  });

  it("createEntryAction", async () => {
    await expectNoServerError((g) => timer.createEntryAction(g));
    await expectNoServerError((g) => timer.createEntryAction({ ...manual, description: g }), { except: [...DATE_CASES, "empty"] });
    await expectNoServerError((g) => timer.createEntryAction({ ...manual, startAt: g }));
    await expectNoServerError((g) => timer.createEntryAction({ ...manual, endAt: g }));
    await expectNoServerError((g) => timer.createEntryAction({ ...manual, projectId: g }));
    await expectNoServerError((g) => timer.createEntryAction({ ...manual, id: g }));
  });

  it("row actions", async () => {
    await expectNoServerError((g) => rows.updateEntryAction(g, { description: "x" }), NOT_FOUND);
    await expectNoServerError((g) => rows.updateEntryAction(ids.entry, g));
    await expectNoServerError((g) => rows.updateEntryAction(ids.entry, { startAt: g }));
    await expectNoServerError((g) => rows.updateEntryAction(ids.entry, { endAt: g }));
    await expectNoServerError((g) => rows.updateEntryAction(ids.entry, { description: g }), { except: [...DATE_CASES, "empty"] });
    await expectNoServerError((g) => rows.deleteEntryAction(g), NOT_FOUND);
    await expectNoServerError((g) => rows.restoreEntryAction(g), NOT_FOUND);
    await expectNoServerError((g) => rows.duplicateEntryAction(g), NOT_FOUND);
    await expectNoServerError((g) => rows.continueEntryAction(g), NOT_FOUND);
  });

  it("the tracker week param", async () => {
    await expectNoServerError((g) => list.loadEntryPage(g));
    await expectNoServerError((g) => list.loadEntriesSince(g));
  });
});

describe("catalog actions", () => {
  it("clients", async () => {
    await expectNoServerError((g) => clients.addClientAction(g), TEXT);
    await expectNoServerError((g) => clients.renameClientAction(ids.client, g), TEXT);
    await expectNoServerError((g) => clients.renameClientAction(g, "x"), NOT_FOUND);
    await expectNoServerError((g) => clients.archiveClientAction(g), NOT_FOUND);
    await expectNoServerError((g) => clients.archiveClientAction(ids.client, g));
    await expectNoServerError((g) => clients.restoreClientAction(g), NOT_FOUND);
    await expectNoServerError((g) => clients.restoreClientAction(ids.client, g));
    await expectNoServerError((g) => clients.deleteClientAction(g), NOT_FOUND);
    await expectNoServerError((g) => clients.undoArchiveClientAction(g, []), NOT_FOUND);
    await expectNoServerError((g) => clients.undoArchiveClientAction(ids.client, g));
    await expectNoServerError((g) => clients.undoArchiveClientAction(ids.client, [g]));
  });

  it("projects", async () => {
    await expectNoServerError((g) => projects.createProjectAction(g));
    await expectNoServerError((g) => projects.createProjectAction({ name: g }), TEXT);
    await expectNoServerError((g) => projects.createProjectAction({ name: "n", clientId: g }), { except: ["empty"] });
    await expectNoServerError((g) => projects.createProjectAction({ name: "n", color: g }));
    await expectNoServerError((g) => projects.createProjectAction({ name: "n", billableByDefault: g }));
    await expectNoServerError((g) => projects.updateProjectAction(ids.project, { name: g }), TEXT);
    await expectNoServerError((g) => projects.updateProjectAction(g, { name: "x" }), NOT_FOUND);
    await expectNoServerError((g) => projects.archiveProjectAction(g), NOT_FOUND);
    await expectNoServerError((g) => projects.restoreProjectAction(g), NOT_FOUND);
    await expectNoServerError((g) => projects.createClientInlineAction(g), TEXT);
  });

  it("tags and the pickers", async () => {
    await expectNoServerError((g) => tags.addTagAction(g), TEXT);
    await expectNoServerError((g) => tags.renameTagAction(ids.tag, g), TEXT);
    await expectNoServerError((g) => tags.renameTagAction(g, "x"), NOT_FOUND);
    await expectNoServerError((g) => tags.archiveTagAction(g), NOT_FOUND);
    await expectNoServerError((g) => tags.restoreTagAction(g), NOT_FOUND);
    await expectNoServerError((g) => picker.createPickerProjectAction(g), TEXT);
    await expectNoServerError((g) => picker.createPickerTagAction(g), TEXT);
  });
});

describe("timesheet actions", () => {
  it("a cell edit", async () => {
    const seen = { ids: [] as string[], seconds: 0 };
    const cell = { date: "2026-12-02", projectId: null, value: "1", seen };
    await expectNoServerError((g) => timesheet.saveCellAction(g));
    await expectNoServerError((g) => timesheet.saveCellAction({ ...cell, date: g }));
    await expectNoServerError((g) => timesheet.saveCellAction({ ...cell, projectId: g }));
    // A string that could be an id names nobody the caller may write for.
    await expectNoServerError((g) => timesheet.saveCellAction({ ...cell, memberId: g }), { answers: ["invalid", "not_found"] });
    // An empty value on an empty cell changes nothing.
    await expectNoServerError((g) => timesheet.saveCellAction({ ...cell, value: g }), { except: ["empty"] });
    await expectNoServerError((g) => timesheet.saveCellAction({ ...cell, seen: g }));
    await expectNoServerError((g) => timesheet.saveCellAction({ ...cell, seen: { ...seen, ids: [g] } }));
    // 42 is a fair number of seconds: it names a cell that has since changed.
    await expectNoServerError((g) => timesheet.saveCellAction({ ...cell, seen: { ...seen, seconds: g } }), { except: ["wrong type (number)"] });
    await expectNoServerError((g) => timesheet.saveCellAction({ ...cell, confirmed: g }));
  });
});

describe("team, workspace, profile and auth actions", () => {
  it("team", async () => {
    await expectNoServerError((g) => account.inviteMember(undefined, form({ email: g, role: "member" })));
    // An empty role means "member" (the form's default).
    await expectNoServerError((g) => account.inviteMember(undefined, form({ email: "new@example.test", role: g })), { except: ["empty"] });
    await expectNoServerError((g) => account.inviteMember(undefined, g));
    await expectNoServerError((g) => account.changeMemberRole(undefined, form({ userId: g, role: "admin" })));
    await expectNoServerError((g) => account.changeMemberRole(undefined, form({ userId: ids.member, role: g })));
    await expectNoServerError((g) => account.removeMemberAction(undefined, form({ userId: g })));
    await expectNoServerError((g) => account.revokeInviteAction(undefined, form({ inviteId: g })));
    await expectNoServerError((g) => account.keepInviteAction(undefined, form({ inviteId: g })));
    await expectNoServerError((g) => account.renameWorkspaceAction(undefined, form({ name: g })), TEXT);
    await expectNoServerError((g) => account.acceptInviteAction(undefined, form({ token: g })));
  });

  it("rates", async () => {
    const rate = { rate: "50", currency: "USD", starts: "date", date: "2026-12-01" };
    const workspace = null;
    await expectNoServerError((g) => settings.setRateAction(workspace, g));
    // An empty rate means "no rate".
    await expectNoServerError((g) => settings.setRateAction(workspace, form({ ...rate, rate: g })), { except: ["empty"] });
    await expectNoServerError((g) => settings.setRateAction(workspace, form({ ...rate, currency: g })), { answers: ["invalid", "conflict"] });
    await expectNoServerError((g) => settings.setRateAction(workspace, form({ ...rate, starts: g, date: "" })));
    await expectNoServerError((g) => settings.setRateAction(workspace, form({ ...rate, date: g })));
    // 42 is a well-formed id that names no rate here.
    await expectNoServerError((g) => settings.setRateAction(workspace, form({ ...rate, rateId: g })), { answers: ["invalid", "conflict"] });
    await expectNoServerError((g) => settings.removeRateAction(workspace, g), { answers: ["invalid", "conflict"] });
  });

  it("the scope of a rate", async () => {
    const good = () => form({ rate: "50", currency: "USD", starts: "date", date: "2026-12-01" });
    const scopes = [(g: never) => g, (g: never) => ({ projectId: g }), (g: never) => ({ userId: g })];
    // Text is a well-formed person id that names nobody here.
    const answers = { answers: ["invalid", "not_found"] };
    for (const scope of scopes) {
      await expectNoServerError((g) => settings.readRatesAction(scope(g)), answers);
      await expectNoServerError((g) => settings.setRateAction(scope(g), good()), answers);
      await expectNoServerError((g) => settings.removeRateAction(scope(g), 1), answers);
    }
  });

  it("currency", async () => {
    const change = { from: "USD", to: "EUR", confirmed: true };
    await expectNoServerError((g) => settings.setCurrencyAction(g));
    await expectNoServerError((g) => settings.setCurrencyAction({ ...change, to: g }), { answers: ["invalid"] });
    await expectNoServerError((g) => settings.setCurrencyAction({ ...change, from: g }), { answers: ["invalid", "conflict"] });
    await expectNoServerError((g) => settings.setCurrencyAction({ ...change, workspaceId: g }), { answers: ["invalid", "conflict"] });
    await expectNoServerError((g) => settings.setCurrencyAction({ ...change, confirmed: g }), { answers: ["invalid"] });
  });

  it("deleting the workspace", async () => {
    const { id: workspaceId, name } = current.ctx!.workspace;
    await expectNoServerError((g) => workspaceActions.deleteWorkspaceAction(g), { answers: ["name"] });
    await expectNoServerError((g) => workspaceActions.deleteWorkspaceAction({ workspaceId, name: g }), { answers: ["name"] });
    await expectNoServerError((g) => workspaceActions.deleteWorkspaceAction({ workspaceId: g, name }), { answers: ["name", "conflict"] });
  });

  it("restoring a workspace", async () => {
    await expectNoServerError((g) => account.restoreWorkspaceAction(form({ workspaceId: g })));
  });

  it("workspace and profile", async () => {
    await expectNoServerError((g) => account.createWorkspaceAction(undefined, form({ name: g })), TEXT);
    const profile = { name: "n", timezone: "UTC", ...PREFS };
    await expectNoServerError((g) => account.updateProfile(undefined, form({ ...profile, name: g })), TEXT);
    for (const field of ["timezone", ...Object.keys(PREFS)]) {
      await expectNoServerError((g) => account.updateProfile(undefined, form({ ...profile, [field]: g })));
    }
    // Switching to a workspace that isn't yours changes nothing and lands on the tracker.
    await expectNoServerError(
      (g) => account.switchWorkspace(form({ workspaceId: g })).catch((e: Error) => (e.message === "redirect /tracker" ? undefined : Promise.reject(e))),
      { answers: ["nothing"] },
    );
    await expectNoServerError((g) => account.changePasswordAction(undefined, form({ currentPassword: g, newPassword: "short", confirmPassword: "short" })));
    const page = { account: ids.user };
    // These requests carry no session cookie, so whatever could be a password is answered with the login page.
    await expectNoServerError(
      (g) => person.deleteAccountAction(undefined, form({ ...page, password: g })).catch((e: Error) => (e.message === "redirect /login?next=%2Faccount%2Fdelete" ? undefined : Promise.reject(e))),
      { answers: ["invalid", "nothing"] },
    );
    for (const listed of ["account", "goes"]) {
      await expectNoServerError((g) => person.deleteAccountAction(undefined, form({ ...page, password: "", [listed]: g })), { answers: ["invalid"] });
    }
  });

  it("sign up and log in", async () => {
    await expectNoServerError((g) => auth.logIn(undefined, form({ email: g, password: "password-1234" })));
    await expectNoServerError((g) => auth.signUp(undefined, form({ name: g, email: "not-an-address" })));
    await expectNoServerError((g) => auth.signUp(undefined, form({ name: "n", email: g, password: "password-1234", workspace: "w" })));
  });
});

describe("request values that pages read", () => {
  it("a list search no name can match finds nothing instead of failing", async () => {
    for (const search of [GARBAGE["NUL byte"], GARBAGE["control characters"], GARBAGE["1 MB string"]]) {
      expect(await listClients(current.ctx!, { search })).toEqual([]);
      expect(await listProjects(current.ctx!, { search })).toEqual([]);
      expect(await listTags(current.ctx!, { search })).toEqual([]);
    }
  });

  it("a garbage invite token names no invite", async () => {
    for (const value of Object.values(GARBAGE)) expect(await previewInviteByToken(value as string)).toBeNull();
  });
});

it('a NUL byte in a client name is "invalid", not pgCode 22021', async () => {
  expect(await clients.addClientAction("Ac\u0000me")).toMatchObject({ ok: false, error: "invalid" });
});

it("none of it wrote anything", async () => {
  expect(await snapshot()).toEqual(before);
  const [row] = await db.select().from(schema.timeEntries).where(eq(schema.timeEntries.id, ids.running));
  expect(row?.endedAt).toBeNull();
});
