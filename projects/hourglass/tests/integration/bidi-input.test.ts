// CLK-155: bidirectional override and isolate controls never reach the database through any create or update path,
// and scripts/sql/strip-bidi-controls.sql cleans rows stored before that, twice over without changing anything.
import { readFileSync } from "node:fs";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { DEFAULT_PREFERENCES } from "@/lib/format";
import * as schema from "@/db/schema";
import type { Context } from "@/server/context";
import { createWorkspace, resolveMembership } from "@/server/workspaces";

const current = vi.hoisted(() => ({ ctx: null as Context | null }));
vi.mock("@/server/context", () => ({
  getContext: async () => {
    if (!current.ctx) throw new Error("test forgot to set a caller");
    return current.ctx;
  },
}));

const url = inject("databaseUrl");
process.env.DATABASE_URL = url;
const te = await import("@/server/time-entries");
const { createClient, renameClient } = await import("@/server/clients");
const { createProject, updateProject } = await import("@/server/projects");
const { createTag, renameTag } = await import("@/server/tags");

const sql = postgres(url, { max: 4, onnotice: () => {} });
const db = drizzle(sql, { schema });

const RLO = "\u202E";
const ISOLATE = "\u2066";
const POP = "\u2069";
const BIDI = /[\u202A-\u202E\u2066-\u2069]/;
const COMPLAINT = `😀 مرحبا שלום 𝕏 ${RLO}evil`;
const COMPLAINT_CLEAN = "😀 مرحبا שלום 𝕏 evil";

function unwrap<T>(r: { ok: true; value: T } | { ok: false; error?: string; code?: string }): T {
  if (!r.ok) throw new Error(`expected ok, got: ${r.error ?? r.code}`);
  return r.value;
}

let userId: string;
let wsId: string;
const ctx = () => ({ workspace: { id: wsId }, role: "owner" as const });

beforeAll(async () => {
  userId = crypto.randomUUID();
  await db.insert(schema.user).values({ id: userId, name: "bidi", email: `bidi-${userId.slice(0, 8)}@example.test` });
  wsId = await createWorkspace(db, userId, "Bidi");
  const m = await resolveMembership(db, userId, wsId);
  if (!m) throw new Error("not a member");
  current.ctx = { user: { id: userId, name: "t", email: "t@example.test", timezone: "UTC", prefs: DEFAULT_PREFERENCES }, workspace: m.workspace, role: m.role, sessionId: "s" };
});
afterAll(async () => {
  await sql.end();
});

const storedDescription = async (id: string) => (await sql<{ description: string }[]>`select description from time_entries where id = ${id}`)[0]?.description;

describe("input paths strip bidi controls", () => {
  it("an entry created with U+202E in the description is stored without it", async () => {
    const e = unwrap(await te.createEntry({ description: COMPLAINT, startAt: "2026-12-01T09:00:00Z", endAt: "2026-12-01T10:00:00Z" }));
    expect(await storedDescription(e.id)).toBe(COMPLAINT_CLEAN);
  });

  it("update, start timer and running-timer update strip it too", async () => {
    const e = unwrap(await te.createEntry({ description: "x", startAt: "2026-12-02T09:00:00Z", endAt: "2026-12-02T10:00:00Z" }));
    unwrap(await te.updateEntry(e.id, { description: `a${RLO}b${ISOLATE}c${POP}` }));
    expect(await storedDescription(e.id)).toBe("abc");

    const t = unwrap(await te.startTimer({ description: `t${RLO}imer` })).entry;
    expect(await storedDescription(t.id)).toBe("timer");
    unwrap(await te.updateRunningTimer(t.id, { description: `r${RLO}un` }));
    expect(await storedDescription(t.id)).toBe("run");
  });

  it("client, project and tag names are stored without them on create and on update", async () => {
    const client = unwrap(await createClient(ctx(), { name: `Ac${RLO}me` }));
    expect(client.name).toBe("Acme");
    expect(unwrap(await renameClient(ctx(), client.id, { name: `Ac${ISOLATE}me 2` })).name).toBe("Acme 2");

    const project = unwrap(await createProject(ctx(), { name: `Web${RLO}site` }));
    expect(project.name).toBe("Website");
    expect(unwrap(await updateProject(ctx(), project.id, { name: `Web${POP}site 2` })).name).toBe("Website 2");

    const tag = unwrap(await createTag(ctx(), { name: `bu${RLO}g` }));
    expect(tag.name).toBe("bug");
    expect(unwrap(await renameTag(ctx(), tag.id, { name: `bu${ISOLATE}g 2` })).name).toBe("bug 2");
  });

  it("keeps RTL text, ZWJ emoji and the LRM/RLM marks end to end", async () => {
    const text = "مرحبا שלום 👨\u200D👩\u200D👧 a\u200Eb\u200Fc";
    const e = unwrap(await te.createEntry({ description: text, startAt: "2026-12-03T09:00:00Z", endAt: "2026-12-03T10:00:00Z" }));
    expect(await storedDescription(e.id)).toBe(text);
  });
});

describe("scripts/sql/strip-bidi-controls.sql", () => {
  const script = readFileSync(new URL("../../scripts/sql/strip-bidi-controls.sql", import.meta.url), "utf8");
  const stamps = async (ids: { entry: string; client: string; tag: string }) => ({
    entry: (await sql`select xmin::text as x from time_entries where id = ${ids.entry}`)[0]?.x,
    client: (await sql`select xmin::text as x from clients where id = ${ids.client}`)[0]?.x,
    tag: (await sql`select xmin::text as x from tags where id = ${ids.tag}`)[0]?.x,
  });

  it("removes the characters from existing rows and a second run changes nothing", async () => {
    const [entry] = await sql<{ id: string }[]>`insert into time_entries (workspace_id, user_id, started_at, ended_at, duration_seconds, description)
      values (${wsId}, ${userId}, '2026-11-01T09:00:00Z', '2026-11-01T10:00:00Z', 3600, ${COMPLAINT}) returning id`;
    const [client] = await sql<{ id: string }[]>`insert into clients (workspace_id, name) values (${wsId}, ${`Legacy${RLO} Co`}) returning id`;
    const [tag] = await sql<{ id: string }[]>`insert into tags (workspace_id, name) values (${wsId}, ${`old${ISOLATE}tag`}) returning id`;
    const [taken] = await sql<{ id: string }[]>`insert into clients (workspace_id, name) values (${wsId}, ${"Dup"}) returning id`;
    const [clash] = await sql<{ id: string }[]>`insert into clients (workspace_id, name) values (${wsId}, ${`D${RLO}up`}) returning id`;

    const [dirtyA] = await sql<{ id: string }[]>`insert into tags (workspace_id, name) values (${wsId}, ${`Twin${RLO}`}) returning id`;
    const [dirtyB] = await sql<{ id: string }[]>`insert into tags (workspace_id, name) values (${wsId}, ${`Twin${ISOLATE}`}) returning id`;

    await sql.unsafe(script);
    expect((await sql`select name from tags where id in ${sql([dirtyA!.id, dirtyB!.id])}`).every((r) => BIDI.test(r.name))).toBe(true);
    expect((await sql`select description from time_entries where id = ${entry!.id}`)[0]?.description).toBe(COMPLAINT_CLEAN);
    expect((await sql`select name from clients where id = ${client!.id}`)[0]?.name).toBe("Legacy Co");
    expect((await sql`select name from tags where id = ${tag!.id}`)[0]?.name).toBe("oldtag");
    expect((await sql`select name from clients where id = ${taken!.id}`)[0]?.name).toBe("Dup");
    expect((await sql`select name from clients where id = ${clash!.id}`)[0]?.name).toMatch(BIDI);

    const after = await stamps({ entry: entry!.id, client: client!.id, tag: tag!.id });
    await sql.unsafe(script);
    expect(await stamps({ entry: entry!.id, client: client!.id, tag: tag!.id })).toEqual(after);
    expect((await sql`select description from time_entries where workspace_id = ${wsId} and description ~ ${BIDI.source}`).length).toBe(0);
  });
});
