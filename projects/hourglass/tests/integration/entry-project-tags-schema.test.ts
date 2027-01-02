// CLK-13: the shape migrations 0006-0008 leave behind. Names and options are what the plan's lock analysis relies on:
// the project FK was added inline (validated without a scan), the tag FK is composite, the report index has INCLUDE.
// CLK-135 (0020-0023) adds composite keys beside the two one-column ones, which stay until a contract migration.
import postgres from "postgres";
import { afterAll, describe, expect, inject, it } from "vitest";

const sql = postgres(inject("databaseUrl"), { max: 2, onnotice: () => {} });
afterAll(async () => {
  await sql.end();
});

type Fk = { name: string; table: string; type: string; validated: boolean; def: string };
const foreignKey = async (name: string) => {
  const [row] = await sql<Fk[]>`
    select conname as name, conrelid::regclass::text as table, confdeltype as type, convalidated as validated, pg_get_constraintdef(oid) as def
    from pg_constraint where contype = 'f' and conname = ${name}`;
  return row;
};
const index = async (name: string) => {
  const [row] = await sql<{ def: string; valid: boolean; unique: boolean }[]>`
    select i.indexdef as def, x.indisvalid as valid, x.indisunique as unique
    from pg_indexes i join pg_index x on x.indexrelid = to_regclass(format('%I.%I', i.schemaname, i.indexname))
    where i.schemaname = 'public' and i.indexname = ${name}`;
  return row;
};

describe("time_entries.project_id", () => {
  it("is a nullable uuid column", async () => {
    const [col] = await sql<{ data_type: string; is_nullable: string; column_default: string | null }[]>`
      select data_type, is_nullable, column_default from information_schema.columns where table_name = 'time_entries' and column_name = 'project_id'`;
    expect(col).toEqual({ data_type: "uuid", is_nullable: "YES", column_default: null });
  });

  it("references projects(id) with ON DELETE RESTRICT and is validated", async () => {
    const fk = await foreignKey("time_entries_project_id_projects_id_fk");
    expect(fk).toMatchObject({ table: "time_entries", type: "r", validated: true });
    expect(fk?.def).toBe("FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE RESTRICT");
  });

  it("has the report index, with INCLUDE, valid", async () => {
    const idx = await index("time_entries_workspace_project_started_idx");
    expect(idx?.def).toBe(
      "CREATE INDEX time_entries_workspace_project_started_idx ON public.time_entries USING btree (workspace_id, project_id, started_at) INCLUDE (user_id, duration_seconds, billable)",
    );
    expect(idx?.valid).toBe(true);
  });
});

describe("time_entry_tags", () => {
  it("has the three columns, all not null, and (time_entry_id, tag_id) as its primary key", async () => {
    const cols = await sql<{ column_name: string; is_nullable: string; data_type: string }[]>`
      select column_name, is_nullable, data_type from information_schema.columns where table_name = 'time_entry_tags' order by column_name`;
    expect(cols).toEqual([
      { column_name: "tag_id", is_nullable: "NO", data_type: "uuid" },
      { column_name: "time_entry_id", is_nullable: "NO", data_type: "uuid" },
      { column_name: "workspace_id", is_nullable: "NO", data_type: "uuid" },
    ]);
    const [pk] = await sql<{ def: string }[]>`select pg_get_constraintdef(oid) as def from pg_constraint where conrelid = 'time_entry_tags'::regclass and contype = 'p'`;
    expect(pk?.def).toBe("PRIMARY KEY (time_entry_id, tag_id)");
  });

  it("deleting an entry cascades; the tag FK is composite and restricts", async () => {
    const entryFk = await foreignKey("time_entry_tags_time_entry_id_time_entries_id_fk");
    expect(entryFk).toMatchObject({ table: "time_entry_tags", type: "c", validated: true });
    expect(entryFk?.def).toBe("FOREIGN KEY (time_entry_id) REFERENCES time_entries(id) ON DELETE CASCADE");
    const tagFk = await foreignKey("time_entry_tags_tag_fk");
    expect(tagFk).toMatchObject({ table: "time_entry_tags", type: "r", validated: true });
    expect(tagFk?.def).toBe("FOREIGN KEY (workspace_id, tag_id) REFERENCES tags(workspace_id, id) ON DELETE RESTRICT");
    const wsFk = await foreignKey("time_entry_tags_workspace_id_workspaces_id_fk");
    expect(wsFk).toMatchObject({ table: "time_entry_tags", type: "c" });
  });

  it("has the tag-first index, valid", async () => {
    const idx = await index("time_entry_tags_tag_entry_idx");
    expect(idx?.def).toBe("CREATE INDEX time_entry_tags_tag_entry_idx ON public.time_entry_tags USING btree (tag_id, time_entry_id)");
    expect(idx?.valid).toBe(true);
  });

  it("has an index that leads with workspace_id (the rule for every new table; also serves the workspace delete cascade), valid", async () => {
    const idx = await index("time_entry_tags_workspace_tag_idx");
    expect(idx?.def).toBe("CREATE INDEX time_entry_tags_workspace_tag_idx ON public.time_entry_tags USING btree (workspace_id, tag_id)");
    expect(idx?.valid).toBe(true);
  });
});

describe("the composite workspace keys (CLK-135)", () => {
  it.each(["projects", "time_entries"])("%s has a valid unique index on (workspace_id, id), the target of a key", async (table) => {
    const name = `${table}_workspace_id_id_key`;
    expect(await index(name)).toEqual({ def: `CREATE UNIQUE INDEX ${name} ON public.${table} USING btree (workspace_id, id)`, valid: true, unique: true });
  });

  it("an entry's project is in the entry's workspace: RESTRICT like the old key, and validated", async () => {
    expect(await foreignKey("time_entries_project_fk")).toEqual({
      name: "time_entries_project_fk",
      table: "time_entries",
      type: "r",
      validated: true,
      def: "FOREIGN KEY (workspace_id, project_id) REFERENCES projects(workspace_id, id) ON DELETE RESTRICT",
    });
  });

  it("a tag link is in its entry's workspace: CASCADE like the old key, and validated", async () => {
    expect(await foreignKey("time_entry_tags_entry_fk")).toEqual({
      name: "time_entry_tags_entry_fk",
      table: "time_entry_tags",
      type: "c",
      validated: true,
      def: "FOREIGN KEY (workspace_id, time_entry_id) REFERENCES time_entries(workspace_id, id) ON DELETE CASCADE",
    });
  });
});
