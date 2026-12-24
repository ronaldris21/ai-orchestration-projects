import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { Role, WorkspaceContext } from "@/server/catalog-common";

const url = inject("databaseUrl");
process.env.DATABASE_URL = url;

// Imported after DATABASE_URL is set: the modules' pooled client reads it on first use.
const clientsMod = await import("@/server/clients");
const projectsMod = await import("@/server/projects");
const {
  activeProjectCounts,
  archiveClient,
  createClient,
  deleteClient,
  getClient,
  listClients,
  renameClient,
  restoreClient,
  undoArchiveClient,
} = clientsMod;
const { archiveProject, createProject, deleteProject, getProject, listProjects, restoreProject, updateProject } =
  projectsMod;
const { trackedSecondsByProject } = projectsMod;

const sql = postgres(url, { max: 2, onnotice: () => {} });

async function newWorkspace(name: string): Promise<string> {
  const [row] = await sql<{ id: string }[]>`insert into workspaces (name) values (${name}) returning id`;
  return row!.id;
}

function ctx(workspaceId: string, role: Role = "owner"): WorkspaceContext {
  return { workspace: { id: workspaceId }, role };
}

function unwrap<T>(r: { ok: true; value: T } | { ok: false; error: string; message: string }): T {
  if (!r.ok) throw new Error(`expected ok, got ${r.error}: ${r.message}`);
  return r.value;
}

let wsA: string;
let wsB: string;

beforeAll(async () => {
  wsA = await newWorkspace("Workspace A");
  wsB = await newWorkspace("Workspace B");
});

afterAll(async () => {
  await sql.end();
});

describe("clients CRUD and archive", () => {
  it("creates, lists, renames, archives, restores and filters by status and search", async () => {
    const a = ctx(wsA, "admin");
    const acme = unwrap(await createClient(a, { name: "  Acme   Corp " }));
    expect(acme).toMatchObject({ name: "Acme Corp", workspaceId: wsA, archivedAt: null });
    const beta = unwrap(await createClient(a, { name: "beta labs" }));

    expect((await listClients(a)).map((c) => c.name)).toEqual(["Acme Corp", "beta labs"]);
    expect((await listClients(a, { search: "LAB" })).map((c) => c.name)).toEqual(["beta labs"]);
    expect(await listClients(a, { search: "%" })).toEqual([]);

    const renamed = unwrap(await renameClient(a, beta.id, { name: "Beta Labs" }));
    expect(renamed.name).toBe("Beta Labs");
    expect(renamed.updatedAt.getTime()).toBeGreaterThanOrEqual(beta.updatedAt.getTime());

    unwrap(await archiveClient(a, acme.id));
    expect((await listClients(a)).map((c) => c.name)).toEqual(["Beta Labs"]);
    expect((await listClients(a, { status: "archived" })).map((c) => c.name)).toEqual(["Acme Corp"]);
    expect(await listClients(a, { status: "all" })).toHaveLength(2);

    unwrap(await restoreClient(a, acme.id));
    expect((await getClient(a, acme.id))?.archivedAt).toBeNull();
  });

  it("rejects a duplicate name case-insensitively, on create and on rename", async () => {
    const a = ctx(wsA);
    unwrap(await createClient(a, { name: "Gamma" }));
    const dup = await createClient(a, { name: "GAMMA" });
    expect(dup).toMatchObject({ ok: false, error: "duplicate" });

    const delta = unwrap(await createClient(a, { name: "Delta" }));
    expect(await renameClient(a, delta.id, { name: "gamma" })).toMatchObject({ ok: false, error: "duplicate" });
  });

  it("allows the same name in different workspaces", async () => {
    unwrap(await createClient(ctx(wsA), { name: "Shared Name" }));
    unwrap(await createClient(ctx(wsB), { name: "shared name" }));
  });

  it("rejects an empty name as invalid", async () => {
    expect(await createClient(ctx(wsA), { name: "   " })).toMatchObject({ ok: false, error: "invalid" });
  });

  it("hard-deletes only an unreferenced client", async () => {
    const a = ctx(wsA);
    const free = unwrap(await createClient(a, { name: "Disposable" }));
    unwrap(await deleteClient(a, free.id));
    expect(await getClient(a, free.id)).toBeNull();

    const busy = unwrap(await createClient(a, { name: "Has Projects" }));
    unwrap(await createProject(a, { name: "Website", clientId: busy.id }));
    expect(await deleteClient(a, busy.id)).toMatchObject({ ok: false, error: "in_use" });
    expect(await getClient(a, busy.id)).not.toBeNull();
  });
});

describe("projects CRUD and archive", () => {
  it("creates with defaults, updates fields, archives and restores", async () => {
    const a = ctx(wsA);
    const client = unwrap(await createClient(a, { name: "Project Client" }));
    const p = unwrap(await createProject(a, { name: "Redesign", clientId: client.id }));
    expect(p).toMatchObject({ name: "Redesign", clientId: client.id, color: "#2563eb", billableByDefault: true });

    const updated = unwrap(
      await updateProject(a, p.id, { name: "Redesign 2027", color: "#16A34A", billableByDefault: false, clientId: null }),
    );
    expect(updated).toMatchObject({ name: "Redesign 2027", color: "#16a34a", billableByDefault: false, clientId: null });

    unwrap(await archiveProject(a, p.id));
    expect((await listProjects(a)).find((x) => x.id === p.id)).toBeUndefined();
    expect((await listProjects(a, { status: "archived" })).map((x) => x.id)).toContain(p.id);
    unwrap(await restoreProject(a, p.id));
    expect((await getProject(a, p.id))?.archivedAt).toBeNull();
  });

  it("lists with the client's name and filters by client and search", async () => {
    const a = ctx(wsA);
    const client = unwrap(await createClient(a, { name: "Listing Client" }));
    unwrap(await createProject(a, { name: "Listed Alpha", clientId: client.id }));
    unwrap(await createProject(a, { name: "Listed Beta" }));
    const byClient = await listProjects(a, { clientId: client.id });
    expect(byClient.map((x) => [x.name, x.clientName])).toEqual([["Listed Alpha", "Listing Client"]]);
    const searched = await listProjects(a, { search: "listed" });
    expect(searched.map((x) => x.name)).toEqual(["Listed Alpha", "Listed Beta"]);
    expect((await listProjects(a, { search: "listed", clientId: null })).map((x) => x.name)).toEqual(["Listed Beta"]);
  });

  it("enforces unique names per workspace + client, case-insensitively", async () => {
    const a = ctx(wsA);
    const c1 = unwrap(await createClient(a, { name: "Uniq One" }));
    const c2 = unwrap(await createClient(a, { name: "Uniq Two" }));
    unwrap(await createProject(a, { name: "Support", clientId: c1.id }));
    unwrap(await createProject(a, { name: "support", clientId: c2.id }));
    expect(await createProject(a, { name: "SUPPORT", clientId: c1.id })).toMatchObject({ ok: false, error: "duplicate" });

    unwrap(await createProject(a, { name: "Internal" }));
    expect(await createProject(a, { name: "internal" })).toMatchObject({ ok: false, error: "duplicate" });
  });

  it("rejects colors outside the palette", async () => {
    expect(await createProject(ctx(wsA), { name: "Off palette", color: "#123456" })).toMatchObject({
      ok: false,
      error: "invalid",
    });
  });

  it("hard-deletes an unreferenced project", async () => {
    const a = ctx(wsA);
    const p = unwrap(await createProject(a, { name: "Throwaway project" }));
    unwrap(await deleteProject(a, p.id));
    expect(await getProject(a, p.id)).toBeNull();
  });
});

describe("restoring something that isn't archived", () => {
  it("returns the client and the project unchanged and takes no snapshot", async () => {
    const a = ctx(wsA);
    const client = unwrap(await createClient(a, { name: "Never archived client" }));
    const project = unwrap(await createProject(a, { name: "Never archived project", clientId: client.id }));
    expect(unwrap(await restoreClient(a, client.id))).toMatchObject({ id: client.id, archivedAt: null });
    expect(unwrap(await restoreProject(a, project.id))).toMatchObject({ id: project.id, archivedAt: null });
  });
});

describe("roles", () => {
  it("members can list but every write is forbidden", async () => {
    const owner = ctx(wsA, "owner");
    const member = ctx(wsA, "member");
    const client = unwrap(await createClient(owner, { name: "Member Visible" }));
    const project = unwrap(await createProject(owner, { name: "Member Visible Project" }));

    expect((await listClients(member)).map((c) => c.id)).toContain(client.id);
    expect((await listProjects(member)).map((p) => p.id)).toContain(project.id);

    const forbidden = { ok: false, error: "forbidden" };
    expect(await createClient(member, { name: "Nope" })).toMatchObject(forbidden);
    expect(await renameClient(member, client.id, { name: "Nope" })).toMatchObject(forbidden);
    expect(await archiveClient(member, client.id)).toMatchObject(forbidden);
    expect(await restoreClient(member, client.id)).toMatchObject(forbidden);
    expect(await deleteClient(member, client.id)).toMatchObject(forbidden);
    expect(await createProject(member, { name: "Nope" })).toMatchObject(forbidden);
    expect(await updateProject(member, project.id, { name: "Nope" })).toMatchObject(forbidden);
    expect(await archiveProject(member, project.id)).toMatchObject(forbidden);
    expect(await restoreProject(member, project.id)).toMatchObject(forbidden);
    expect(await deleteProject(member, project.id)).toMatchObject(forbidden);

    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from clients where name = 'Nope'`;
    expect(n).toBe(0);
  });
});

describe("workspace isolation (IDOR)", () => {
  it("workspace B cannot read, list, modify or delete workspace A's clients and projects by id", async () => {
    const a = ctx(wsA, "owner");
    const b = ctx(wsB, "owner");
    const client = unwrap(await createClient(a, { name: "A Secret Client" }));
    const project = unwrap(await createProject(a, { name: "A Secret Project", clientId: client.id }));

    // Reads
    expect(await getClient(b, client.id)).toBeNull();
    expect(await getProject(b, project.id)).toBeNull();
    expect((await listClients(b, { status: "all" })).map((c) => c.id)).not.toContain(client.id);
    expect((await listProjects(b, { status: "all" })).map((p) => p.id)).not.toContain(project.id);
    expect(await listProjects(b, { clientId: client.id })).toEqual([]);

    // Writes by id all miss
    const notFound = { ok: false, error: "not_found" };
    expect(await renameClient(b, client.id, { name: "Pwned" })).toMatchObject(notFound);
    expect(await archiveClient(b, client.id)).toMatchObject(notFound);
    expect(await restoreClient(b, client.id)).toMatchObject(notFound);
    expect(await deleteClient(b, client.id)).toMatchObject(notFound);
    expect(await updateProject(b, project.id, { name: "Pwned" })).toMatchObject(notFound);
    expect(await archiveProject(b, project.id)).toMatchObject(notFound);
    expect(await restoreProject(b, project.id)).toMatchObject(notFound);
    expect(await deleteProject(b, project.id)).toMatchObject(notFound);

    // B can't attach its own project to A's client
    expect(await createProject(b, { name: "Hijack", clientId: client.id })).toMatchObject({
      ok: false,
      error: "invalid",
    });

    // A's rows are untouched
    const [c] = await sql`select name, archived_at from clients where id = ${client.id}`;
    const [p] = await sql`select name, archived_at from projects where id = ${project.id}`;
    expect(c).toEqual({ name: "A Secret Client", archived_at: null });
    expect(p).toEqual({ name: "A Secret Project", archived_at: null });
  });

  it("the database itself refuses a project pointing at another workspace's client", async () => {
    const client = unwrap(await createClient(ctx(wsA), { name: "FK Guarded" }));
    await expect(
      sql`insert into projects (workspace_id, client_id, name, color) values (${wsB}, ${client.id}, 'Cross', '#2563eb')`,
    ).rejects.toMatchObject({ code: "23503" });
  });

  it("malformed ids are not found, not a 500", async () => {
    expect(await getClient(ctx(wsA), "not-a-uuid")).toBeNull();
    expect(await renameClient(ctx(wsA), "1 or 1=1", { name: "x" })).toMatchObject({ ok: false, error: "not_found" });
  });
});

describe("archiving a client cascades to its active projects (CLK-154)", () => {
  async function seed(workspaceId: string, label: string) {
    const owner = ctx(workspaceId, "owner");
    const client = unwrap(await createClient(owner, { name: `${label} Globex` }));
    const other = unwrap(await createClient(owner, { name: `${label} Other` }));
    const one = unwrap(await createProject(owner, { name: `${label} One`, clientId: client.id }));
    const two = unwrap(await createProject(owner, { name: `${label} Two`, clientId: client.id }));
    const old = unwrap(await createProject(owner, { name: `${label} Old`, clientId: client.id }));
    unwrap(await archiveProject(owner, old.id));
    const elsewhere = unwrap(await createProject(owner, { name: `${label} Elsewhere`, clientId: other.id }));
    const loose = unwrap(await createProject(owner, { name: `${label} Loose` }));
    return { owner, client, other, one, two, old, elsewhere, loose };
  }

  async function archivedAt(table: "clients" | "projects", id: string): Promise<Date | null> {
    const [row] = await sql<{ archived_at: Date | null }[]>`select archived_at from ${sql(table)} where id = ${id}`;
    return row!.archived_at;
  }

  it("archives the client and only its active projects, and says which", async () => {
    const { owner, client, one, two, old, elsewhere, loose } = await seed(wsA, "cascade");
    const oldBefore = await archivedAt("projects", old.id);

    const result = unwrap(await archiveClient(owner, client.id));
    expect(result.client).toMatchObject({ id: client.id });
    expect(result.projectIds.toSorted()).toEqual([one.id, two.id].toSorted());

    expect(await archivedAt("clients", client.id)).not.toBeNull();
    expect(await archivedAt("projects", one.id)).not.toBeNull();
    expect(await archivedAt("projects", two.id)).not.toBeNull();
    expect(await archivedAt("projects", old.id)).toEqual(oldBefore);
    expect(await archivedAt("projects", elsewhere.id)).toBeNull();
    expect(await archivedAt("projects", loose.id)).toBeNull();
  });

  it("a client with no active projects archives alone", async () => {
    const owner = ctx(wsA, "owner");
    const client = unwrap(await createClient(owner, { name: "Cascade Empty" }));
    expect(unwrap(await archiveClient(owner, client.id)).projectIds).toEqual([]);
    expect(await archivedAt("clients", client.id)).not.toBeNull();
  });

  it("undo restores the client and exactly the projects that action archived", async () => {
    const { owner, client, one, two, old } = await seed(wsA, "undo");
    const { projectIds } = unwrap(await archiveClient(owner, client.id));

    unwrap(await undoArchiveClient(owner, client.id, projectIds));
    expect(await archivedAt("clients", client.id)).toBeNull();
    expect(await archivedAt("projects", one.id)).toBeNull();
    expect(await archivedAt("projects", two.id)).toBeNull();
    expect(await archivedAt("projects", old.id)).not.toBeNull();
  });

  it("undo can't restore a project that belongs to another client or workspace", async () => {
    const { owner, client, elsewhere } = await seed(wsA, "undo-scope");
    const b = await seed(wsB, "undo-scope-b");
    unwrap(await archiveClient(owner, client.id));
    unwrap(await archiveProject(owner, elsewhere.id));
    unwrap(await archiveClient(b.owner, b.client.id));

    unwrap(await undoArchiveClient(owner, client.id, [elsewhere.id, b.one.id]));
    expect(await archivedAt("projects", elsewhere.id)).not.toBeNull();
    expect(await archivedAt("projects", b.one.id)).not.toBeNull();
    expect(await undoArchiveClient(owner, client.id, ["not-a-uuid"])).toMatchObject({ ok: false, error: "invalid" });
  });

  it("a member can't archive or undo, and workspace B can't touch A's client or projects", async () => {
    const { owner, client, one } = await seed(wsA, "guard");
    const forbidden = { ok: false, error: "forbidden" };
    expect(await archiveClient(ctx(wsA, "member"), client.id)).toMatchObject(forbidden);

    const b = ctx(wsB, "owner");
    expect(await archiveClient(b, client.id)).toMatchObject({ ok: false, error: "not_found" });
    expect(await archivedAt("clients", client.id)).toBeNull();
    expect(await archivedAt("projects", one.id)).toBeNull();

    const { projectIds } = unwrap(await archiveClient(owner, client.id));
    expect(await undoArchiveClient(ctx(wsA, "member"), client.id, projectIds)).toMatchObject(forbidden);
    expect(await undoArchiveClient(b, client.id, projectIds)).toMatchObject({ ok: false, error: "not_found" });
    expect(await archivedAt("clients", client.id)).not.toBeNull();
    expect(await archivedAt("projects", one.id)).not.toBeNull();
  });

  it("is all-or-nothing: a failing project update leaves the client and every project active", async () => {
    const { owner, client, one, two } = await seed(wsA, "atomic");
    await sql.unsafe(`
      create or replace function reject_poison() returns trigger language plpgsql as $$
        begin raise exception 'poisoned project'; end $$;
      create trigger poison_projects before update on projects for each row
        when (new.name = 'atomic Two' and new.archived_at is not null) execute function reject_poison();
    `);
    try {
      await expect(archiveClient(owner, client.id)).rejects.toThrow();
    } finally {
      await sql.unsafe("drop trigger poison_projects on projects; drop function reject_poison();");
    }
    expect(await archivedAt("clients", client.id)).toBeNull();
    expect(await archivedAt("projects", one.id)).toBeNull();
    expect(await archivedAt("projects", two.id)).toBeNull();
  });

  it("counts each client's active projects inside the caller's workspace only", async () => {
    const { owner, client, other } = await seed(wsA, "counts");
    const counts = await activeProjectCounts(owner);
    expect(counts[client.id]).toBe(2);
    expect(counts[other.id]).toBe(1);
    expect(Object.values(counts).every((n) => n > 0)).toBe(true);
    expect(await activeProjectCounts(ctx(wsB, "member"))).not.toHaveProperty(client.id);
  });
});

describe("tracked time per project", () => {
  async function person(workspaceId: string, name: string, role: Role): Promise<string> {
    const id = `tracked-${name}-${workspaceId}`;
    await sql`insert into "user" (id, name, email, email_verified) values (${id}, ${name}, ${`${id}@example.test`}, true)`;
    await sql`insert into workspace_members (workspace_id, user_id, role) values (${workspaceId}, ${id}, ${role})`;
    return id;
  }
  async function log(workspaceId: string, userId: string, projectId: string | null, seconds: number | null) {
    const started = new Date("2026-03-09T09:00:00Z");
    const ended = seconds === null ? null : new Date(started.getTime() + seconds * 1000);
    await sql`insert into time_entries (workspace_id, user_id, project_id, started_at, ended_at, duration_seconds)
      values (${workspaceId}, ${userId}, ${projectId}, ${started}, ${ended}, ${seconds})`;
  }

  it("sums stopped entries per project: the workspace's for owners and admins, their own for members, none of another workspace's", async () => {
    const ws = await newWorkspace("Tracked");
    const other = await newWorkspace("Tracked elsewhere");
    const owner = await person(ws, "owner", "owner");
    const admin = await person(ws, "admin", "admin");
    const member = await person(ws, "member", "member");
    const stranger = await person(other, "stranger", "owner");
    const web = unwrap(await createProject(ctx(ws), { name: "Web" })).id;
    const app = unwrap(await createProject(ctx(ws), { name: "App" })).id;
    const idle = unwrap(await createProject(ctx(ws), { name: "Idle" })).id;
    const theirs = unwrap(await createProject(ctx(other), { name: "Theirs" })).id;
    await log(ws, owner, web, 3600);
    await log(ws, member, web, 90);
    await log(ws, member, app, 60);
    await log(ws, admin, null, 500);
    await log(ws, admin, idle, null); // a running timer
    await log(other, stranger, theirs, 7200);

    const as = (userId: string, role: Role) => trackedSecondsByProject({ ...ctx(ws, role), user: { id: userId } });
    const everyone = new Map([[web, 3690], [app, 60]]);
    expect(await as(owner, "owner")).toEqual(everyone);
    expect(await as(admin, "admin")).toEqual(everyone);
    expect(await as(member, "member")).toEqual(new Map([[web, 90], [app, 60]]));
  });
});
