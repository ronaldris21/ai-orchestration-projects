import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { Role, WorkspaceContext } from "@/server/catalog-common";

const url = inject("databaseUrl");
process.env.DATABASE_URL = url;

// Imported after DATABASE_URL is set: the modules' pooled client reads it on first use.
const clientsMod = await import("@/server/clients");
const projectsMod = await import("@/server/projects");
const { pageProjects } = await import("@/server/project-page");
const {
  activeProjectCounts,
  archiveClient,
  archivedWithClients,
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

  /** What the Undo button holds once `archiveClient` has answered. */
  const claimOf = (archived: { stamp: string; projectIds: string[] }) => ({ stamp: archived.stamp, count: archived.projectIds.length });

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
    const archived = unwrap(await archiveClient(owner, client.id));

    unwrap(await undoArchiveClient(owner, client.id, claimOf(archived)));
    expect(await archivedAt("clients", client.id)).toBeNull();
    expect(await archivedAt("projects", one.id)).toBeNull();
    expect(await archivedAt("projects", two.id)).toBeNull();
    expect(await archivedAt("projects", old.id)).not.toBeNull();
  });

  it("undo can't restore a project that belongs to another client or workspace", async () => {
    const { owner, client, elsewhere } = await seed(wsA, "undo-scope");
    const b = await seed(wsB, "undo-scope-b");
    const archived = unwrap(await archiveClient(owner, client.id));
    unwrap(await archiveProject(owner, elsewhere.id));
    unwrap(await archiveClient(b.owner, b.client.id));

    unwrap(await undoArchiveClient(owner, client.id, claimOf(archived)));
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

    const archived = unwrap(await archiveClient(owner, client.id));
    expect(await undoArchiveClient(ctx(wsA, "member"), client.id, claimOf(archived))).toMatchObject(forbidden);
    expect(await undoArchiveClient(b, client.id, claimOf(archived))).toMatchObject({ ok: false, error: "not_found" });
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

  describe("Undo is bound to the archive's own stamp (CLK-156)", () => {
    const refused = { ok: false, error: "invalid", message: expect.stringContaining("Nothing was restored") };

    /** The stamps of one client and its projects at full precision, to show that a call changed no row. */
    async function stamps(clientId: string) {
      return sql`
        select id, archived_at::text from clients where id = ${clientId}
        union all select id, archived_at::text from projects where client_id = ${clientId}
        order by id`;
    }

    it("an old Undo after the client was restored and archived again restores nothing", async () => {
      const { owner, client, one, two } = await seed(wsA, "rearchived");
      const first = unwrap(await archiveClient(owner, client.id));
      unwrap(await restoreClient(owner, client.id));
      unwrap(await restoreProject(owner, one.id));
      unwrap(await restoreProject(owner, two.id));
      unwrap(await archiveClient(owner, client.id));
      const before = await stamps(client.id);

      expect(await undoArchiveClient(owner, client.id, claimOf(first))).toMatchObject(refused);
      expect(await stamps(client.id)).toEqual(before);
    });

    it("tells an old Undo from the new one for a client with no projects", async () => {
      const owner = ctx(wsA, "owner");
      const client = unwrap(await createClient(owner, { name: "Stamp Empty" }));
      const first = unwrap(await archiveClient(owner, client.id));
      unwrap(await restoreClient(owner, client.id));
      const second = unwrap(await archiveClient(owner, client.id));
      const before = await stamps(client.id);

      expect(await undoArchiveClient(owner, client.id, claimOf(first))).toMatchObject(refused);
      expect(await stamps(client.id)).toEqual(before);
      unwrap(await undoArchiveClient(owner, client.id, claimOf(second)));
      expect(await archivedAt("clients", client.id)).toBeNull();
    });

    it("a second Undo changes no rows and says so", async () => {
      const { owner, client, one } = await seed(wsA, "twice");
      const archived = unwrap(await archiveClient(owner, client.id));
      unwrap(await undoArchiveClient(owner, client.id, claimOf(archived)));
      unwrap(await archiveProject(owner, one.id));
      const before = await stamps(client.id);

      expect(await undoArchiveClient(owner, client.id, claimOf(archived))).toMatchObject(refused);
      expect(await stamps(client.id)).toEqual(before);
    });

    it("two people at once: one archive takes effect, and one Undo", async () => {
      const { owner, client, one, two, old } = await seed(wsA, "race");
      const archives = await Promise.all([archiveClient(owner, client.id), archiveClient(owner, client.id)]);
      expect(archives.map((r) => r.ok).toSorted()).toEqual([false, true]);
      const won = unwrap(archives.find((r) => r.ok)!);

      const undos = await Promise.all([
        undoArchiveClient(owner, client.id, claimOf(won)),
        undoArchiveClient(owner, client.id, claimOf(won)),
      ]);
      expect(undos.map((r) => r.ok).toSorted()).toEqual([false, true]);
      expect(await archivedAt("clients", client.id)).toBeNull();
      expect(await archivedAt("projects", one.id)).toBeNull();
      expect(await archivedAt("projects", two.id)).toBeNull();
      expect(await archivedAt("projects", old.id)).not.toBeNull();
    });

    it("a second archive from a stale tab writes nothing, and the first Undo still restores the projects", async () => {
      const { owner, client, one, two } = await seed(wsA, "stale-tab");
      const first = unwrap(await archiveClient(owner, client.id));
      const before = await stamps(client.id);

      expect(await archiveClient(owner, client.id)).toMatchObject({
        ok: false,
        error: "invalid",
        message: expect.stringContaining("already archived"),
      });
      expect(await stamps(client.id)).toEqual(before);

      unwrap(await undoArchiveClient(owner, client.id, claimOf(first)));
      expect(await archivedAt("projects", one.id)).toBeNull();
      expect(await archivedAt("projects", two.id)).toBeNull();
    });

    it("a project archived by itself, before or after the client, stays archived", async () => {
      const { owner, client, one, two, old } = await seed(wsA, "by-hand");
      const archived = unwrap(await archiveClient(owner, client.id));
      unwrap(await restoreProject(owner, one.id));
      unwrap(await archiveProject(owner, one.id));

      unwrap(await undoArchiveClient(owner, client.id, claimOf(archived)));
      expect(await archivedAt("projects", one.id)).not.toBeNull();
      expect(await archivedAt("projects", two.id)).toBeNull();
      expect(await archivedAt("projects", old.id)).not.toBeNull();
    });

    it("compares the stamp to the microsecond and restores nothing for a forged one", async () => {
      const { owner, client, one, two, old } = await seed(wsA, "forged");
      const archived = unwrap(await archiveClient(owner, client.id));
      const [returned] = await sql<{ exact: boolean }[]>`
        select archived_at = ${archived.stamp}::text::timestamptz as exact from clients where id = ${client.id}`;
      expect(returned!.exact).toBe(true);

      await sql`update clients set archived_at = '2026-01-02 03:04:05.123456+00' where id = ${client.id}`;
      await sql`update projects set archived_at = '2026-01-02 03:04:05.123456+00' where id in (${one.id}, ${two.id})`;
      const before = await stamps(client.id);
      const forged = [
        { stamp: "2000-01-01T00:00:00.000000Z", count: 2 },
        { stamp: "2026-01-02T03:04:05.123000Z", count: 2 },
        { stamp: "2026-01-02T03:04:05.123456Z", count: 1 },
      ];
      for (const claim of forged) expect(await undoArchiveClient(owner, client.id, claim)).toMatchObject(refused);
      expect(await stamps(client.id)).toEqual(before);

      // Ids a caller adds are not read: the project archived earlier stays archived.
      unwrap(await undoArchiveClient(owner, client.id, { stamp: "2026-01-02T03:04:05.123456Z", count: 3, projectIds: [old.id] }));
      expect(await archivedAt("projects", one.id)).toBeNull();
      expect(await archivedAt("projects", two.id)).toBeNull();
      expect(await archivedAt("projects", old.id)).not.toBeNull();
    });

    it("another workspace or a member can't use the right stamp, and rows elsewhere that carry it stay archived", async () => {
      const { owner, client, one, elsewhere } = await seed(wsA, "stamp-scope");
      const b = await seed(wsB, "stamp-scope-b");
      const archived = unwrap(await archiveClient(owner, client.id));
      await sql`
        update projects set archived_at = (select archived_at from clients where id = ${client.id})
        where id in (${elsewhere.id}, ${b.one.id})`;

      expect(await undoArchiveClient(ctx(wsA, "member"), client.id, claimOf(archived))).toMatchObject({ ok: false, error: "forbidden" });
      expect(await undoArchiveClient(b.owner, client.id, claimOf(archived))).toMatchObject({ ok: false, error: "not_found" });
      expect(await archivedAt("projects", one.id)).not.toBeNull();

      unwrap(await undoArchiveClient(owner, client.id, claimOf(archived)));
      expect(await archivedAt("projects", one.id)).toBeNull();
      expect(await archivedAt("projects", elsewhere.id)).not.toBeNull();
      expect(await archivedAt("projects", b.one.id)).not.toBeNull();
    });

    it("refuses an archive when the project count the user saw is out of date, and reports the live one", async () => {
      const { owner, client } = await seed(wsA, "moved-count");
      unwrap(await createProject(owner, { name: "moved-count Three", clientId: client.id }));
      const before = await stamps(client.id);

      expect(await archiveClient(owner, client.id, 2)).toMatchObject({
        ok: false,
        activeProjects: 3,
        message: expect.stringContaining("3 active projects"),
      });
      expect(await stamps(client.id)).toEqual(before);
      expect(unwrap(await archiveClient(owner, client.id, 3)).projectIds).toHaveLength(3);
    });
  });

  describe("Restore offers the projects archived with the client (CLK-193)", () => {
    /** A client archived with two projects, beside one archived by hand earlier and one by hand later. */
    async function archivedEarlierAndLater(label: string) {
      const seeded = await seed(wsA, label);
      const { owner, client } = seeded;
      const later = unwrap(await createProject(owner, { name: `${label} Later`, clientId: client.id }));
      unwrap(await archiveClient(owner, client.id));
      unwrap(await restoreProject(owner, later.id));
      unwrap(await archiveProject(owner, later.id));
      return { ...seeded, later };
    }

    async function allArchivedAt(clientId: string) {
      return sql`
        select id, archived_at::text from clients where id = ${clientId}
        union all select id, archived_at::text from projects where client_id = ${clientId}
        order by id`;
    }

    it("counts only the projects that carry the client's stamp, in the caller's workspace", async () => {
      const { owner, client, other, elsewhere } = await archivedEarlierAndLater("offer-count");
      // Its only project was archived by hand before the client was, so nothing went with it.
      unwrap(await archiveProject(owner, elsewhere.id));
      unwrap(await archiveClient(owner, other.id));

      const offers = await archivedWithClients(owner);
      expect(offers[client.id]?.count).toBe(2);
      expect(offers[other.id]).toBeUndefined();
      expect((await archivedWithClients(ctx(wsB)))[client.id]).toBeUndefined();
      // A page asks only for its own rows, and another workspace's ids read nothing (CLK-409).
      expect(Object.keys(await archivedWithClients(owner, [client.id, other.id]))).toEqual([client.id]);
      expect(await archivedWithClients(owner, [other.id])).toEqual({});
      expect(await archivedWithClients(owner, [])).toEqual({});
      expect(await archivedWithClients(ctx(wsB), [client.id])).toEqual({});
    });

    it("restoring both brings back exactly the stamped projects; those archived alone, earlier or later, stay", async () => {
      const { owner, client, one, two, old, later } = await archivedEarlierAndLater("offer-both");
      const offer = (await archivedWithClients(owner))[client.id]!;

      expect(unwrap(await undoArchiveClient(owner, client.id, offer)).restored).toBe(2);
      expect(await archivedAt("clients", client.id)).toBeNull();
      expect(await archivedAt("projects", one.id)).toBeNull();
      expect(await archivedAt("projects", two.id)).toBeNull();
      expect(await archivedAt("projects", old.id)).not.toBeNull();
      expect(await archivedAt("projects", later.id)).not.toBeNull();
      expect((await archivedWithClients(owner))[client.id]).toBeUndefined();
    });

    it("restores nothing when the caller saw another number of projects archived with the client", async () => {
      const { owner, client } = await archivedEarlierAndLater("offer-stale");
      const before = await allArchivedAt(client.id);

      expect(await restoreClient(owner, client.id, 0)).toMatchObject({
        ok: false,
        error: "invalid",
        message: expect.stringContaining("2 projects archived with it"),
      });
      expect(await restoreClient(ctx(wsA, "member"), client.id, 2)).toMatchObject({ ok: false, error: "forbidden" });
      expect(await restoreClient(ctx(wsB), client.id, 2)).toMatchObject({ ok: false, error: "not_found" });
      expect(await restoreClient(owner, client.id, "2")).toMatchObject({ ok: false, error: "invalid" });
      expect(await allArchivedAt(client.id)).toEqual(before);

      // "Client only" states no number, and leaves every project as it was.
      expect(unwrap(await restoreClient(owner, client.id)).archivedProjects).toBe(4);
      expect(await archivedAt("clients", client.id)).toBeNull();
    });

    it("two people restoring both at once: one takes effect", async () => {
      const { owner, client, one, two } = await archivedEarlierAndLater("offer-race");
      const offer = (await archivedWithClients(owner))[client.id]!;

      const both = await Promise.all([undoArchiveClient(owner, client.id, offer), undoArchiveClient(owner, client.id, offer)]);
      expect(both.map((r) => r.ok).toSorted()).toEqual([false, true]);
      expect(await archivedAt("clients", client.id)).toBeNull();
      expect(await archivedAt("projects", one.id)).toBeNull();
      expect(await archivedAt("projects", two.id)).toBeNull();
    });

    it("one restoring both while another restores the client only: never some of the projects", async () => {
      for (const round of [1, 2, 3, 4]) {
        const { owner, client, one, two } = await archivedEarlierAndLater(`offer-mixed-${round}`);
        const offer = (await archivedWithClients(owner))[client.id]!;

        const calls = [() => undoArchiveClient(owner, client.id, offer), () => restoreClient(owner, client.id)] as const;
        const [first, second] = round % 2 ? calls : ([calls[1], calls[0]] as const);
        const results = await Promise.all([first(), second()]);
        const both = results[round % 2 ? 0 : 1]!;

        expect(await archivedAt("clients", client.id)).toBeNull();
        const stayed = [await archivedAt("projects", one.id), await archivedAt("projects", two.id)].map((at) => at !== null);
        expect(stayed).toEqual([!both.ok, !both.ok]);
      }
    });
  });

  it("restoring a client answers how many of its projects are still archived, and no other client's", async () => {
    const { owner, client, other, one } = await seed(wsA, "still-archived");
    unwrap(await archiveProject(owner, one.id));
    unwrap(await archiveClient(owner, other.id));
    unwrap(await archiveClient(owner, client.id));
    expect(unwrap(await restoreClient(owner, client.id)).archivedProjects).toBe(3);
    const empty = unwrap(await createClient(owner, { name: "still-archived none" }));
    unwrap(await archiveClient(owner, empty.id));
    expect(unwrap(await restoreClient(owner, empty.id)).archivedProjects).toBe(0);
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
  async function person(workspaceId: string, id: string, role: Role) {
    await sql`insert into "user" (id, name, email, email_verified) values (${id}, ${id}, ${`${id}@example.test`}, true)`;
    await sql`insert into workspace_members (workspace_id, user_id, role) values (${workspaceId}, ${id}, ${role})`;
  }

  async function log(workspaceId: string, userId: string, projectId: string | null, seconds: number | null) {
    const start = new Date("2026-03-02T09:00:00Z");
    const end = seconds === null ? null : new Date(start.getTime() + seconds * 1000);
    await sql`insert into time_entries (workspace_id, user_id, project_id, started_at, ended_at, duration_seconds)
      values (${workspaceId}, ${userId}, ${projectId}, ${start}, ${end}, ${seconds})`;
  }

  it("adds stopped entries: the workspace's for owners and admins, their own for a member, never another workspace's", async () => {
    const ws = await newWorkspace("Tracked");
    const other = await newWorkspace("Tracked elsewhere");
    await person(ws, "tracked-owner", "owner");
    await person(ws, "tracked-member", "member");
    await person(other, "tracked-outsider", "owner");
    const worked = unwrap(await createProject(ctx(ws), { name: "Worked", color: "#2563eb" }));
    const idle = unwrap(await createProject(ctx(ws), { name: "Idle", color: "#2563eb" }));
    const theirs = unwrap(await createProject(ctx(other), { name: "Theirs", color: "#2563eb" }));
    await log(ws, "tracked-owner", worked.id, 3600);
    await log(ws, "tracked-member", worked.id, 90);
    await log(ws, "tracked-owner", null, 500);
    await log(ws, "tracked-member", idle.id, null);
    await log(other, "tracked-outsider", theirs.id, 700);

    /** The projects with time, as the list shows them to this person. */
    const as = async (role: Role, id: string) => {
      const { rows } = await pageProjects({ ...ctx(ws, role), user: { id } }, { sort: "name", dir: "asc", page: 1 });
      return rows.filter((p) => p.trackedSeconds > 0).map((p) => [p.id, p.trackedSeconds]);
    };
    expect(await as("owner", "tracked-owner")).toEqual([[worked.id, 3690]]);
    expect(await as("admin", "nobody")).toEqual([[worked.id, 3690]]);
    expect(await as("member", "tracked-member")).toEqual([[worked.id, 90]]);
  });
});
