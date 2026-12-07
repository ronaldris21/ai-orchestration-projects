import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { WorkspaceRole } from "@/db/schema";

const url = inject("databaseUrl");
process.env.DATABASE_URL = url;

// Imported after DATABASE_URL is set: the module's pooled client reads it on first use.
const { archiveTag, createTag, listTags, renameTag, restoreTag } = await import("@/server/tags");
type TagContext = import("@/server/tags").TagContext;

const sql = postgres(url, { max: 2, onnotice: () => {} });

async function newWorkspace(name: string): Promise<string> {
  const [row] = await sql<{ id: string }[]>`insert into workspaces (name) values (${name}) returning id`;
  return row!.id;
}

function ctx(workspaceId: string, role: WorkspaceRole = "owner"): TagContext {
  return { workspace: { id: workspaceId }, role };
}

function unwrap<T>(r: { ok: true; value: T } | { ok: false; error: string; message: string }): T {
  if (!r.ok) throw new Error(`expected ok, got ${r.error}: ${r.message}`);
  return r.value;
}

async function storedName(id: string): Promise<string | undefined> {
  const [row] = await sql<{ name: string }[]>`select name from tags where id = ${id}`;
  return row?.name;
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

describe("tags CRUD and archive", () => {
  it("creates, lists, renames, archives, restores and filters by status and search", async () => {
    const ws = await newWorkspace("CRUD");
    const a = ctx(ws, "admin");
    const meeting = unwrap(await createTag(a, { name: "  meeting  " }));
    expect(meeting).toMatchObject({ name: "meeting", workspaceId: ws, archivedAt: null });
    const bug = unwrap(await createTag(a, { name: "Bugfix" }));

    expect((await listTags(a)).map((t) => t.name)).toEqual(["Bugfix", "meeting"]);
    expect((await listTags(a, { search: "MEET" })).map((t) => t.name)).toEqual(["meeting"]);
    expect(await listTags(a, { search: "%" })).toEqual([]);

    const renamed = unwrap(await renameTag(a, meeting.id, { name: "meetings" }));
    expect(renamed.name).toBe("meetings");
    expect(renamed.updatedAt.getTime()).toBeGreaterThanOrEqual(meeting.updatedAt.getTime());

    const archived = unwrap(await archiveTag(a, meeting.id));
    expect(archived.archivedAt).toBeInstanceOf(Date);
    expect((await listTags(a)).map((t) => t.name)).toEqual(["Bugfix"]);
    expect((await listTags(a, { status: "archived" })).map((t) => t.name)).toEqual(["meetings"]);
    expect((await listTags(a, { status: "all" })).map((t) => t.name)).toEqual(["Bugfix", "meetings"]);
    expect((await listTags(a, { status: "archived", search: "bug" })).map((t) => t.name)).toEqual([]);

    unwrap(await restoreTag(a, meeting.id));
    expect((await listTags(a)).map((t) => t.name)).toEqual(["Bugfix", "meetings"]);
    expect(bug.archivedAt).toBeNull();
  });

  it("rejects a duplicate name case-insensitively on create and rename, including against archived tags", async () => {
    const ws = await newWorkspace("Dupes");
    const a = ctx(ws);
    const gamma = unwrap(await createTag(a, { name: "Gamma" }));
    expect(await createTag(a, { name: "  GAMMA " })).toEqual({ ok: false, error: "duplicate", message: 'A tag named "GAMMA" already exists' });

    const delta = unwrap(await createTag(a, { name: "Delta" }));
    expect(await renameTag(a, delta.id, { name: "gamma" })).toMatchObject({ ok: false, error: "duplicate" });
    expect(await storedName(delta.id)).toBe("Delta");

    unwrap(await archiveTag(a, gamma.id));
    expect(await createTag(a, { name: "gamma" })).toMatchObject({ ok: false, error: "duplicate" });

    // Changing only the case of a tag's own name is a rename, not a duplicate.
    expect(unwrap(await renameTag(a, delta.id, { name: "DELTA" })).name).toBe("DELTA");
  });

  it("allows the same name in different workspaces", async () => {
    unwrap(await createTag(ctx(wsA), { name: "Shared" }));
    unwrap(await createTag(ctx(wsB), { name: "shared" }));
  });

  it("rejects empty and over-long names as invalid", async () => {
    const a = ctx(wsA);
    expect(await createTag(a, { name: "   " })).toMatchObject({ ok: false, error: "invalid" });
    expect(await createTag(a, { name: "x".repeat(101) })).toMatchObject({ ok: false, error: "invalid" });
    expect(unwrap(await createTag(a, { name: "y".repeat(100) })).name).toHaveLength(100);
    const t = unwrap(await createTag(a, { name: "valid" }));
    expect(await renameTag(a, t.id, { name: "" })).toMatchObject({ ok: false, error: "invalid" });
  });

  it("treats a malformed id as not found", async () => {
    const a = ctx(wsA);
    expect(await renameTag(a, "not-a-uuid", { name: "x" })).toMatchObject({ ok: false, error: "not_found" });
    expect(await archiveTag(a, "' or 1=1 --")).toMatchObject({ ok: false, error: "not_found" });
    expect(await restoreTag(a, 42)).toMatchObject({ ok: false, error: "not_found" });
  });
});

describe("restoring a tag that isn't archived", () => {
  it("returns it unchanged", async () => {
    const a = ctx(await newWorkspace("Not archived"));
    const t = unwrap(await createTag(a, { name: "fresh" }));
    expect(unwrap(await restoreTag(a, t.id))).toMatchObject({ id: t.id, archivedAt: null });
  });
});

describe("tag permissions", () => {
  it("a member can list and create but can't rename, archive or restore", async () => {
    const ws = await newWorkspace("Roles");
    const owner = ctx(ws, "owner");
    const member = ctx(ws, "member");

    const mine = unwrap(await createTag(member, { name: "member-made" }));
    expect(mine.workspaceId).toBe(ws);
    expect((await listTags(member)).map((t) => t.name)).toEqual(["member-made"]);

    expect(await renameTag(member, mine.id, { name: "renamed" })).toMatchObject({ ok: false, error: "forbidden" });
    expect(await archiveTag(member, mine.id)).toMatchObject({ ok: false, error: "forbidden" });
    unwrap(await archiveTag(owner, mine.id));
    expect(await restoreTag(member, mine.id)).toMatchObject({ ok: false, error: "forbidden" });

    const [row] = await sql<{ name: string; archived_at: Date | null }[]>`select name, archived_at from tags where id = ${mine.id}`;
    expect(row?.name).toBe("member-made");
    expect(row?.archived_at).not.toBeNull();
  });

  it("owners and admins can rename, archive and restore", async () => {
    const ws = await newWorkspace("Managers");
    for (const role of ["owner", "admin"] as const) {
      const c = ctx(ws, role);
      const t = unwrap(await createTag(c, { name: `${role}-tag` }));
      unwrap(await renameTag(c, t.id, { name: `${role}-renamed` }));
      unwrap(await archiveTag(c, t.id));
      unwrap(await restoreTag(c, t.id));
    }
  });
});

describe("workspace isolation (IDOR)", () => {
  it("workspace B can't read, rename, archive or restore workspace A's tags", async () => {
    const a = ctx(wsA, "owner");
    const b = ctx(wsB, "owner");
    const secret = unwrap(await createTag(a, { name: "a-secret" }));

    expect((await listTags(b, { status: "all" })).map((t) => t.id)).not.toContain(secret.id);
    expect(await listTags(b, { status: "all", search: "a-secret" })).toEqual([]);

    expect(await renameTag(b, secret.id, { name: "hijacked" })).toEqual({ ok: false, error: "not_found", message: "Tag not found" });
    expect(await archiveTag(b, secret.id)).toMatchObject({ ok: false, error: "not_found" });
    expect(await storedName(secret.id)).toBe("a-secret");

    unwrap(await archiveTag(a, secret.id));
    expect(await restoreTag(b, secret.id)).toMatchObject({ ok: false, error: "not_found" });
    const [row] = await sql<{ archived_at: Date | null }[]>`select archived_at from tags where id = ${secret.id}`;
    expect(row?.archived_at).not.toBeNull();
  });

  it("a name taken in workspace A doesn't block workspace B, and B's create lands in B", async () => {
    unwrap(await createTag(ctx(wsA), { name: "Only In A" }));
    const t = unwrap(await createTag(ctx(wsB), { name: "only in a" }));
    expect(t.workspaceId).toBe(wsB);
  });
});
