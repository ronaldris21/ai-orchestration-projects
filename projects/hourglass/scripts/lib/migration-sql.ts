// Expand → migrate → contract, read from the SQL itself. Each statement of a pending migration is parsed with
// Postgres's own grammar (libpg-query, PG 18) and sorted into what the running (old) app survives:
// - expand: allowed anywhere (the allow-list below; everything not on it is denied by default);
// - contract: drops, renames and other DDL the old app may break on; allowed only under a `-- contract:` header;
// - backfill: row rewrites with a WHERE; allowed only under a `-- backfill:` header, alone in their migration;
// - concurrently: CREATE [UNIQUE] INDEX CONCURRENTLY; allowed only under a `-- concurrently:` header, alone in its
//   migration, because it can't run inside the migrator's transaction (docs/schema-contract.md). UNIQUE only when
//   uniqueIndexProblem finds none;
// - blocking: a plain CREATE INDEX on a table that already exists; it blocks every write while it builds, so it's always refused;
// - never: TRUNCATE, DELETE, and SQL the parser can't see into (DO, functions, CALL, EXECUTE, SELECT): no header helps.
import { isDeepStrictEqual } from "node:util";
import { parse, scan } from "libpg-query";

export type Verdict = "expand" | "contract" | "backfill" | "concurrently" | "blocking" | "never";
export type IndexInfo = {
  name: string;
  schema: string;
  table: string;
  unique: boolean;
  ifNotExists: boolean;
  /** Key columns (not INCLUDE) that are bare column names: no expression, no COLLATE, no opclass. */
  plainKeys: string[];
  /** Has a WHERE clause. */
  partial: boolean;
};
/** A column a statement drops from a table, so a reader can ask where that column is used, not only its name. */
export type DroppedColumn = { schema: string; table: string; column: string };
export type Statement = { text: string; node: string; verdict: Verdict; why: string; names: string[]; index?: IndexInfo; columns?: DroppedColumn[] };
export type Header =
  | { kind: "none" }
  | { kind: "contract"; ticket: string; expandsIn: string }
  | { kind: "backfill"; ticket: string }
  | { kind: "concurrently"; ticket: string }
  | { kind: "malformed"; line: string };

const CONTRACT = /^--\s*contract:\s*([A-Z]+-\d+)\s+expands-in:\s*(\S+)\s*$/;
const BACKFILL = /^--\s*backfill:\s*([A-Z]+-\d+)\s*$/;
const CONCURRENTLY = /^--\s*concurrently:\s*([A-Z]+-\d+)\s*$/;

/** The `-- contract:` / `-- backfill:` / `-- concurrently:` line among the comment lines that open the file. */
export function parseHeader(sql: string): Header {
  for (const raw of sql.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    if (!line.startsWith("--")) break;
    const c = CONTRACT.exec(line);
    if (c) return { kind: "contract", ticket: c[1]!, expandsIn: c[2]! };
    const b = BACKFILL.exec(line);
    if (b) return { kind: "backfill", ticket: b[1]! };
    const k = CONCURRENTLY.exec(line);
    if (k) return { kind: "concurrently", ticket: k[1]! };
    if (/^--\s*(contract|backfill|concurrently)\b/i.test(line)) return { kind: "malformed", line };
  }
  return { kind: "none" };
}

type Node = Record<string, unknown>;
const OPAQUE = new Set(["DoStmt", "CreateFunctionStmt", "CallStmt", "ExecuteStmt", "PrepareStmt", "SelectStmt", "CopyStmt"]);
const ROW_WRITES = ["DeleteStmt", "UpdateStmt", "MergeStmt", "InsertStmt", "TruncateStmt"];
const SAFE_CREATE = new Set(["CreateStmt", "CreateEnumStmt", "CompositeTypeStmt", "CreateSeqStmt", "CommentStmt"]);
const SAFE_ALTER = new Set(["AT_DropNotNull", "AT_ValidateConstraint"]);

const sval = (n: unknown): string => ((n as { String?: { sval?: string } })?.String?.sval ?? "");
/** The unqualified name of a dropped object, whatever node wraps it (String, List, ObjectWithArgs, TypeName). */
function lastName(n: unknown): string {
  if (Array.isArray(n)) return lastName(n[n.length - 1]);
  const o = (n ?? {}) as { String?: unknown; List?: { items?: unknown[] }; ObjectWithArgs?: { objname?: unknown[] }; TypeName?: { names?: unknown[] } };
  if (o.String) return sval(o);
  return o.List ? lastName(o.List.items) : o.ObjectWithArgs ? lastName(o.ObjectWithArgs.objname) : o.TypeName ? lastName(o.TypeName.names) : "";
}

/** Every node type nested anywhere under `n`, so a DELETE hidden in a CTE is still seen. */
function nestedTypes(n: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(n)) for (const x of n) nestedTypes(x, out);
  else if (n && typeof n === "object") {
    for (const [k, v] of Object.entries(n)) {
      if (/^[A-Z]/.test(k)) out.add(k);
      nestedTypes(v, out);
    }
  }
  return out;
}

type Cmd = { subtype: string; def?: Node; name?: string; behavior?: string };

function alterCmd(cmd: Cmd, table: string, createdHere: Set<string>, addedHere: Set<string>): Pick<Statement, "verdict" | "why" | "names"> {
  const ok = (why: string) => ({ verdict: "expand" as const, why, names: [] });
  const contract = (why: string, names: string[] = []) => ({ verdict: "contract" as const, why, names });
  if (SAFE_ALTER.has(cmd.subtype)) return ok(cmd.subtype);
  if (createdHere.has(table)) return ok(`${cmd.subtype} on ${table}, created in this migration`);
  switch (cmd.subtype) {
    case "AT_AddColumn": {
      const col = cmd.def?.ColumnDef as { colname: string; constraints?: { Constraint: { contype: string } }[] };
      const kinds = (col.constraints ?? []).map((c) => c.Constraint.contype);
      if (kinds.includes("CONSTR_CHECK")) return contract(`ADD COLUMN ${col.colname} with a CHECK: old inserts may violate it`);
      if (kinds.includes("CONSTR_NOTNULL") && !kinds.some((k) => ["CONSTR_DEFAULT", "CONSTR_IDENTITY", "CONSTR_GENERATED"].includes(k)))
        return contract(`ADD COLUMN ${col.colname} NOT NULL without a DEFAULT: the old app's inserts omit it`);
      return ok(`ADD COLUMN ${col.colname}`);
    }
    case "AT_ColumnDefault":
      return cmd.def ? ok(`SET DEFAULT on ${table}.${cmd.name}`) : contract(`DROP DEFAULT on ${table}.${cmd.name}: old inserts may rely on it`);
    case "AT_AddConstraint": {
      const c = cmd.def?.Constraint as { contype: string; skip_validation?: boolean; fk_attrs?: unknown[] };
      if (c.skip_validation) return ok(`${c.contype} NOT VALID`);
      if (c.contype === "CONSTR_FOREIGN" && (c.fk_attrs ?? []).every((a) => addedHere.has(`${table}.${sval(a)}`)))
        return ok("FOREIGN KEY on columns added in this migration");
      return contract(`ADD ${c.contype} validated on existing rows of ${table}`);
    }
    case "AT_DropColumn":
      return contract(`DROP COLUMN ${table}.${cmd.name}`, [cmd.name ?? ""]);
    case "AT_DropConstraint":
      return contract(`DROP CONSTRAINT ${cmd.name}`, [cmd.name ?? ""]);
    default:
      return contract(`ALTER TABLE ${table} ${cmd.subtype}`);
  }
}

/** Sorts every statement of one migration file. Throws on SQL Postgres can't parse. */
export async function classifySql(sql: string): Promise<Statement[]> {
  const { stmts = [] } = (await parse(sql)) as { stmts?: { stmt: Node; stmt_location?: number; stmt_len?: number }[] };
  const createdHere = new Set<string>();
  const addedHere = new Set<string>();
  const out: Statement[] = [];
  for (const s of stmts) {
    const [node, body] = Object.entries(s.stmt)[0] as [string, Node];
    const start = s.stmt_location ?? 0;
    const text = (s.stmt_len ? sql.slice(start, start + s.stmt_len) : sql.slice(start))
      .replace(/--[^\n]*\n/g, " ").replace(/\s+/g, " ").trim();
    const say = (verdict: Verdict, why: string, names: string[] = [], index?: IndexInfo, columns?: DroppedColumn[]) =>
      out.push({ text, node, verdict, why, names: names.filter(Boolean), ...(index && { index }), ...(columns?.length && { columns }) });
    const nested = nestedTypes(body);
    const relation = body.relation as { relname?: string; schemaname?: string; relpersistence?: string } | undefined;
    const relname = relation?.relname ?? "";
    const table = `${relation?.schemaname ?? "public"}.${relname}`;

    if (OPAQUE.has(node)) say("never", `${node}: the check can't see what it does`);
    else if (node === "TruncateStmt") say("never", "TRUNCATE deletes every row");
    else if (node === "DeleteStmt" || node === "MergeStmt") say("never", `${node} deletes or rewrites rows`);
    else if (node !== "InsertStmt" && node !== "UpdateStmt" && ROW_WRITES.some((t) => nested.has(t))) say("never", `${node} hides a row write`);
    else if (node === "UpdateStmt") {
      if (!body.whereClause) say("never", "UPDATE without WHERE: not idempotent");
      else if (ROW_WRITES.some((t) => nested.has(t))) say("never", "UPDATE hides another row write");
      else say("backfill", `UPDATE ${relname}`);
    } else if (node === "InsertStmt") {
      const conflict = (body.onConflictClause as { action?: string } | undefined)?.action;
      if (["DeleteStmt", "UpdateStmt", "MergeStmt", "TruncateStmt"].some((t) => nested.has(t))) say("never", "INSERT hides a row write");
      else if (conflict === "ONCONFLICT_UPDATE") say("backfill", `INSERT … ON CONFLICT DO UPDATE on ${relname}`);
      else say("expand", `INSERT into ${relname}`);
    } else if (node === "IndexStmt") {
      const index: IndexInfo = {
        name: String(body.idxname ?? ""),
        schema: relation?.schemaname ?? "public",
        table: relname,
        unique: Boolean(body.unique),
        ifNotExists: Boolean(body.if_not_exists),
        plainKeys: plainKeyColumns(body.indexParams),
        partial: Boolean(body.whereClause),
      };
      if (body.concurrent) say("concurrently", `CREATE INDEX CONCURRENTLY ${index.name}`, [], index);
      else if (createdHere.has(table)) say("expand", `CREATE INDEX on ${relname}, created in this migration`, [], index);
      else say("blocking", `CREATE INDEX ${index.name} blocks writes on "${relname}" while it builds`, [], index);
    } else if (SAFE_CREATE.has(node)) {
      // Only a new permanent table counts: IF NOT EXISTS may be a no-op on an existing one, and a TEMP table only
      // shadows the real one for this session.
      if (node === "CreateStmt" && !body.if_not_exists && relation?.relpersistence === "p") createdHere.add(table);
      say("expand", node);
    } else if (node === "AlterEnumStmt") {
      if (body.oldVal) say("contract", `RENAME VALUE ${body.oldVal}: the old app writes the old label`, [String(body.oldVal)]);
      else say("expand", `ADD VALUE ${body.newVal}`);
    } else if (node === "AlterTableStmt") {
      const cmds = ((body.cmds as { AlterTableCmd: Cmd }[]) ?? []).map((c) => c.AlterTableCmd);
      for (const c of cmds)
        if (c.subtype === "AT_AddColumn") addedHere.add(`${table}.${(c.def?.ColumnDef as { colname: string }).colname}`);
      const verdicts = cmds.map((c) => alterCmd(c, table, createdHere, addedHere));
      const bad = verdicts.filter((v) => v.verdict !== "expand");
      // A table's column only: CASCADE takes other objects with it, and DROP ATTRIBUTE changes a type.
      const columns = cmds
        .filter((c) => body.objtype === "OBJECT_TABLE" && c.subtype === "AT_DropColumn" && c.behavior === "DROP_RESTRICT")
        .map((c) => ({ schema: relation?.schemaname ?? "public", table: relname, column: c.name ?? "" }));
      if (bad.length) say("contract", bad.map((v) => v.why).join("; "), bad.flatMap((v) => v.names), undefined, columns);
      else say("expand", verdicts.map((v) => v.why).join("; "));
    } else if (node === "DropStmt") {
      const objects = (body.objects as unknown[]) ?? [];
      say("contract", `DROP ${String(body.removeType).replace("OBJECT_", "")}`, objects.map(lastName));
    } else if (node === "RenameStmt") {
      const old = (body.subname as string | undefined) || relname || lastName(body.object);
      say("contract", `RENAME ${String(body.renameType).replace("OBJECT_", "")} ${old}`, [old]);
    } else if (node === "AlterObjectSchemaStmt") say("contract", `SET SCHEMA on ${relname}`, [relname]);
    else say("contract", `${node} is not on the expand-safe list`);
  }
  return out;
}

type IndexElem = { name?: string; expr?: unknown; collation?: unknown[]; opclass?: unknown[] };

function plainKeyColumns(params: unknown): string[] {
  return ((params as { IndexElem: IndexElem }[] | undefined) ?? []).flatMap(({ IndexElem: e }) =>
    e.name && !e.expr && !e.collation?.length && !e.opclass?.length ? [e.name] : [],
  );
}

/** The index a migration file builds, when it holds exactly one CREATE INDEX CONCURRENTLY and nothing else. */
export async function concurrentIndex(sql: string): Promise<IndexInfo | null> {
  const [only, ...rest] = await classifySql(sql);
  return !only || rest.length || only.verdict !== "concurrently" || !only.index ? null : only.index;
}

/**
 * A UNIQUE index can't fail on existing rows, or reject a write the table's primary key accepts, when its key columns
 * hold every primary-key column as a bare column: rows that differ on the PK differ on any superset of it, and PK
 * columns are NOT NULL. The proof needs an immediate PK, which callers pass as `null` when there is none.
 * Returns null when the index is fine (or not unique), otherwise the reason.
 */
export function uniqueIndexProblem(index: IndexInfo, primaryKey: readonly string[] | null): string | null {
  if (!index.unique) return null;
  const { name, table } = index;
  if (index.schema !== "public") return `UNIQUE index ${name}: only the public schema is supported (the index is on ${index.schema}.${table})`;
  if (!primaryKey?.length) return `UNIQUE index ${name}: ${table} has no primary key (or its primary key is deferrable), so the index could reject existing rows or the old app's writes`;
  if (index.partial) return `UNIQUE index ${name}: a partial (WHERE) unique index is not supported`;
  const missing = primaryKey.filter((c) => !index.plainKeys.includes(c));
  return missing.length
    ? `UNIQUE index ${name} on ${table} must include primary key column(s) ${missing.join(", ")} as bare columns (no expression, COLLATE or opclass): otherwise it can fail on existing duplicates and reject the old app's writes`
    : null;
}

/** What `pg_index` says an index is. Two indexes with the same shape do the same job for the planner, for ON CONFLICT inference and for uniqueness. */
export type IndexShape = {
  method: string;
  unique: boolean;
  nullsNotDistinct: boolean;
  constraint: [primary: boolean, exclusion: boolean, immediate: boolean];
  keys: string[];
  include: string[];
  collations: string[];
  opclasses: string[];
  options: number[];
  expressions: string | null;
  predicate: string | null;
};

const SHAPE_LABELS: readonly [keyof IndexShape, string][] = [
  ["method", "access method"],
  ["unique", "uniqueness"],
  ["nullsNotDistinct", "NULLS NOT DISTINCT"],
  ["constraint", "constraint (primary key, exclusion or deferrable)"],
  ["keys", "key columns"],
  ["include", "INCLUDE columns"],
  ["collations", "collations"],
  ["opclasses", "operator classes"],
  ["options", "sort order (DESC/NULLS FIRST)"],
  ["expressions", "expressions"],
  ["predicate", "WHERE predicate"],
];

/** Human names of the fields in which `found` differs from `requested`, in IndexShape order; [] when they are equal. */
export const shapeDifferences = (found: IndexShape, requested: IndexShape): string[] =>
  SHAPE_LABELS.filter(([field]) => !isDeepStrictEqual(found[field], requested[field])).map(([, label]) => label);

type Token = { tokenName: string; keywordKind: number; start: number; end: number };
const COMMENTS = new Set(["C_COMMENT", "SQL_COMMENT"]);
/** An identifier, quoted for SQL text. */
export const ident = (name: string) => `"${name.replace(/"/g, '""')}"`;

/** The one IndexStmt of `sql`; throws when `sql` holds anything else or more than one statement. */
async function onlyIndexStmt(sql: string): Promise<{ body: Node; relation: { schemaname?: string; relname: string; location: number } }> {
  const { stmts = [] } = (await parse(sql)) as { stmts?: { stmt: Node }[] };
  const body = stmts.length === 1 ? (stmts[0]!.stmt.IndexStmt as Node | undefined) : undefined;
  if (!body) throw new Error(`expected exactly one CREATE INDEX statement, found ${stmts.length} statement(s)`);
  return { body, relation: body.relation as { schemaname?: string; relname: string; location: number } };
}

/** The statement with everything the probe rewrites taken out, for comparison: no locations, no CONCURRENTLY, no relation name. */
function withoutRewritten({ body, relation }: Awaited<ReturnType<typeof onlyIndexStmt>>): unknown {
  const drop = (n: unknown): unknown =>
    Array.isArray(n) ? n.map(drop) : n && typeof n === "object" ? Object.fromEntries(Object.entries(n).filter(([k]) => k !== "location").map(([k, v]) => [k, drop(v)])) : n;
  const stmt = structuredClone({ ...body, relation }) as Node & { relation: Node };
  delete stmt.concurrent;
  delete stmt.relation.schemaname;
  delete stmt.relation.relname;
  return drop(stmt);
}

/**
 * The CREATE INDEX CONCURRENTLY of a `-- concurrently:` file, rewritten to build the same index on pg_temp.<table> inside a
 * transaction: the CONCURRENTLY keyword removed and the relation replaced, by byte offsets from libpg-query's scanner (UTF-8
 * bytes, so the splice is done on a Buffer). Throws unless both the input and the result are exactly one statement and the
 * result parses to the same IndexStmt apart from those two edits.
 */
export async function probeStatement(sql: string): Promise<string> {
  const original = await onlyIndexStmt(sql);
  if (!original.body.concurrent) throw new Error("the statement is not a CREATE INDEX CONCURRENTLY");
  const bytes = Buffer.from(sql, "utf8");
  const { tokens } = (await scan(sql)) as { tokens: Token[] };
  const text = (t: Token) => bytes.subarray(t.start, t.end).toString("utf8");
  const significant = tokens.filter((t) => !COMMENTS.has(t.tokenName));
  const isName = (t: Token | undefined): t is Token => !!t && (t.tokenName === "IDENT" || t.tokenName === "UIDENT" || t.keywordKind > 0);

  const first = significant.findIndex((t) => t.start === original.relation.location);
  if (first < 0 || !isName(significant[first])) throw new Error("cannot find the table name of the statement");
  let last = first;
  const isDot = (t: Token | undefined) => !!t && text(t) === ".";
  while (isDot(significant[last + 1])) {
    if (!isName(significant[last + 2])) throw new Error("cannot read the qualified table name of the statement");
    last += 2;
  }
  const afterIndex = significant.findIndex((t) => t.keywordKind > 0 && text(t).toUpperCase() === "INDEX");
  const cic = significant.findIndex((t, i) => i > afterIndex && i < first && t.keywordKind > 0 && text(t).toUpperCase() === "CONCURRENTLY");
  if (afterIndex < 0 || cic < 0) throw new Error("cannot find the CONCURRENTLY keyword of the statement");

  const next = tokens[tokens.indexOf(significant[cic]!) + 1]!;
  const relation = Buffer.from(`pg_temp.${ident(original.relation.relname)}`, "utf8");
  const probe = Buffer.concat([
    bytes.subarray(0, significant[cic]!.start),
    bytes.subarray(next.start, significant[first]!.start),
    relation,
    bytes.subarray(significant[last]!.end),
  ]).toString("utf8");

  const rewritten = await onlyIndexStmt(probe);
  const { schemaname, relname } = rewritten.relation;
  if (rewritten.body.concurrent || schemaname !== "pg_temp" || relname !== original.relation.relname || !isDeepStrictEqual(withoutRewritten(rewritten), withoutRewritten(original)))
    throw new Error("the probe statement differs from the migration's statement in more than CONCURRENTLY and the table");
  return probe;
}
