// CLK-135: what the composite workspace keys do to a database that already holds a row that breaks the rule. The tests
// run the committed drizzle/ in three steps, on a database of their own: up to the indexes, the keys, the validation. The
// last step ends at 0023, so a later migration changes nothing here.
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MIGRATIONS_DIR, type ThrowawayDb, createThrowawayDb, runMigrations } from "../../scripts/lib/db";
import { type MigrationFolder, beforeMigration, throughTag } from "./helpers/migration-fixture";

let own: ThrowawayDb;
let sql: postgres.Sql;
const folders: MigrationFolder[] = [];
const migrateWith = (folder: MigrationFolder) => {
  folders.push(folder);
  return runMigrations(own.url, { migrationsFolder: folder.dir });
};
const migrateUntil = (next: RegExp) => migrateWith(beforeMigration(MIGRATIONS_DIR, next));
const validate = () => migrateWith(throughTag(MIGRATIONS_DIR, "0023_validate_workspace_fks"));

const ids = { user: crypto.randomUUID(), wsA: crypto.randomUUID(), wsB: crypto.randomUUID(), projectB: crypto.randomUUID(), tagA: crypto.randomUUID(), tagB: crypto.randomUUID() };
const addEntry = async (projectId: string | null) =>
  (await sql<{ id: string }[]>`insert into time_entries (workspace_id, user_id, project_id, description, started_at) values (${ids.wsA}, ${ids.user}, ${projectId}, 'kept', now()) returning id`)[0]!.id;
const stopAll = () => sql`update time_entries set ended_at = started_at + interval '1 hour', duration_seconds = 3600 where ended_at is null`;
const addLink = (entryId: string, tagId: string, workspaceId: string) => sql`insert into time_entry_tags (time_entry_id, tag_id, workspace_id) values (${entryId}, ${tagId}, ${workspaceId})`;
const rows = async () => ({
  entries: await sql`select * from time_entries order by id`,
  links: await sql`select * from time_entry_tags order by time_entry_id, tag_id`,
});
const keys = async () =>
  Object.fromEntries(
    (await sql<{ name: string; validated: boolean }[]>`select conname as name, convalidated as validated from pg_constraint where conname in ('time_entries_project_fk', 'time_entry_tags_entry_fk')`).map((k) => [k.name, k.validated]),
  );

let badEntry: string;
beforeAll(async () => {
  own = await createThrowawayDb("ci");
  sql = postgres(own.url, { max: 2, onnotice: () => {} });
  await migrateUntil(/_composite_workspace_fks$/);
  await sql`insert into "user" (id, name, email, email_verified) values (${ids.user}, 'A', 'a@example.test', true)`;
  await sql`insert into workspaces (id, name) values (${ids.wsA}, 'A Co'), (${ids.wsB}, 'B Co')`;
  await sql`insert into projects (id, workspace_id, name, color) values (${ids.projectB}, ${ids.wsB}, 'B project', '#112233')`;
  await sql`insert into tags (id, workspace_id, name) values (${ids.tagA}, ${ids.wsA}, 'a'), (${ids.tagB}, ${ids.wsB}, 'b')`;
  // One entry of A on a project of B, and one link of B on that entry.
  badEntry = await addEntry(ids.projectB);
  await addLink(badEntry, ids.tagB, ids.wsB);
  await stopAll();
});
afterAll(async () => {
  for (const f of folders) f.remove();
  await sql?.end();
  await own?.drop();
});

describe("a database that holds a bad entry and a bad link", () => {
  it("takes the keys, refuses new bad rows, and the validation fails and changes nothing", async () => {
    const before = await rows();
    expect(await keys()).toEqual({});

    expect((await migrateUntil(/_validate_workspace_fks$/)).applied).toBe(1);
    expect(await keys()).toEqual({ time_entries_project_fk: false, time_entry_tags_entry_fk: false });
    expect(await rows()).toEqual(before);

    await expect(addEntry(ids.projectB)).rejects.toMatchObject({ code: "23503", constraint_name: "time_entries_project_fk" });
    const good = await addEntry(null);
    await expect(addLink(good, ids.tagB, ids.wsB)).rejects.toMatchObject({ code: "23503", constraint_name: "time_entry_tags_entry_fk" });
    await addLink(good, ids.tagA, ids.wsA);

    const held = await rows();
    await expect(validate()).rejects.toMatchObject({ code: "23503", constraint_name: "time_entries_project_fk" });
    // The entry put right, the link alone stops it too, and the first key's validation is rolled back with it.
    await sql`update time_entries set project_id = null where id = ${badEntry}`;
    await expect(validate()).rejects.toMatchObject({ code: "23503", constraint_name: "time_entry_tags_entry_fk" });
    expect(await keys()).toEqual({ time_entries_project_fk: false, time_entry_tags_entry_fk: false });
    expect((await rows()).links).toEqual(held.links);
    expect((await rows()).entries).toEqual(held.entries.map((e) => (e.id === badEntry ? { ...e, project_id: null } : e)));

    await sql`delete from time_entry_tags where time_entry_id = ${badEntry}`;
    expect((await validate()).applied).toBe(1);
    expect(await keys()).toEqual({ time_entries_project_fk: true, time_entry_tags_entry_fk: true });
  });
});
