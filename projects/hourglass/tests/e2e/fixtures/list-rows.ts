// Rows for the paged lists (CLK-409): "Tag 0001", "Tag 0002"... in the order the list shows them.
import type postgres from "postgres";
import type { Workspace } from "./account";

export async function seedRows(db: postgres.Sql, workspace: Workspace, table: "clients" | "projects" | "tags", n: number, { archived = false } = {}) {
  const prefix = table === "clients" ? "Client" : table === "tags" ? "Tag" : "Project";
  const rows = await db`
    insert into ${db(table)} ${table === "projects" ? db`(workspace_id, name, color)` : db`(workspace_id, name)`}
    select ${workspace.id}, ${prefix} || ' ' || lpad(i::text, 4, '0') ${table === "projects" ? db`, '#2563eb'` : db``}
    from generate_series(1, ${n}) as i
    returning id`;
  if (archived) await db`update ${db(table)} set archived_at = now() where id in ${db(rows.map((r) => r.id as string))}`;
}
