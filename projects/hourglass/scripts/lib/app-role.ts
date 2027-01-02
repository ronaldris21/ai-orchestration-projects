// The app's database role: what it may do on each table, the SQL that makes a database match, and the check that it does.
//
// `hourglass_app` has the grants on every served database but cannot log in yet: the app still connects as the owner until
// CLK-104 part b. Every app on a throwaway database (CI, previews, the deploy's regression, the new image on its rehearsal
// copy, prove:error-log) logs in as a role of its own run, `<database>_app`, with the same grants.
import { createHash, createHmac, pbkdf2Sync, randomBytes } from "node:crypto";
import postgres from "postgres";
import { registerSecret } from "./env";

export const APP_ROLE = "hourglass_app";
export type TablePrivilege = "SELECT" | "INSERT" | "UPDATE" | "DELETE";
export type AppGrants = { readonly default: readonly TablePrivilege[]; readonly narrowed: Readonly<Record<string, readonly TablePrivilege[]>> };

/** A table with no entry gets the default. One that needs less adds an entry; one that needs more is a design change. */
export const APP_GRANTS: AppGrants = {
  default: ["SELECT", "INSERT", "UPDATE", "DELETE"],
  narrowed: {
    // Written once, then deleted by undo or by the purge (CLK-128, CLK-144).
    time_entry_tombstones: ["SELECT", "INSERT", "DELETE"],
    // A history the app only adds to. Its rows go with their workspace, by a cascade that runs as the table's owner.
    workspace_currency_changes: ["SELECT", "INSERT"],
    // Opened, then closed. Turning one into another would skip closing its page at the provider (CLK-458).
    billing_open_checkouts: ["SELECT", "INSERT", "DELETE"],
  },
};

/** Fixed advisory-lock key ("hrglsgra" as ASCII). Every grant run on a database takes it. */
export const APP_GRANT_LOCK_KEY = "7526191642779808353"; // bigint

/** The login of one throwaway database. A sweep drops a role by this name alone, so nothing else may be named like it. */
export const RUN_ROLE_NAME = /^(ci|preview|rehearsal_[0-9a-f]{12})_\d{13}_[0-9a-f]{6}_app$/;
export const runRoleOf = (dbName: string): string => `${dbName}_app`;

type Sql = postgres.Sql | postgres.TransactionSql;
type Attribute = "rolsuper" | "rolcreatedb" | "rolcreaterole" | "rolreplication" | "rolbypassrls";
const OFF: Record<Attribute, string> = {
  rolsuper: "NOSUPERUSER",
  rolcreatedb: "NOCREATEDB",
  rolcreaterole: "NOCREATEROLE",
  rolreplication: "NOREPLICATION",
  rolbypassrls: "NOBYPASSRLS",
};
const ATTRIBUTES = Object.keys(OFF) as Attribute[];
const ALL_OFF = Object.values(OFF).join(" ");

/** GRANT and CREATE ROLE cannot bind parameters, so a name goes into the text only when it needs no escaping. */
function ident(name: string): string {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`refusing ${JSON.stringify(name)} as a database identifier`);
  return `"${name}"`;
}

/** The statements that give `role` its grants on database `db`, whose tables `owner` creates. Running them twice ends the same. */
export function appGrantStatements(role: string, owner: string, db: string, grants: AppGrants = APP_GRANTS): string[] {
  const to = ident(role);
  const all = grants.default.join(", ");
  const creator = `ALTER DEFAULT PRIVILEGES FOR ROLE ${ident(owner)} IN SCHEMA public`;
  const revokes = Object.entries(grants.narrowed).map(([table, allowed]) => `REVOKE ${grants.default.filter((p) => !allowed.includes(p)).join(", ")} ON ${ident(table)} FROM ${to}`);
  return [
    `GRANT CONNECT ON DATABASE ${ident(db)} TO ${to}`,
    `GRANT USAGE ON SCHEMA public TO ${to}`,
    `GRANT ${all} ON ALL TABLES IN SCHEMA public TO ${to}`,
    ...revokes,
    `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${to}`,
    `${creator} GRANT ${all} ON TABLES TO ${to}`,
    `${creator} GRANT USAGE, SELECT ON SEQUENCES TO ${to}`,
  ];
}

/** Creates `role` if it is missing and turns off any attribute it should not have. It never touches LOGIN. */
async function ensureRole(tx: postgres.TransactionSql, role: string): Promise<void> {
  const read = () => tx<Record<Attribute, boolean>[]>`select rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls from pg_roles where rolname = ${role}`;
  let [found] = await read();
  if (!found) {
    try {
      await tx.savepoint((sp) => sp.unsafe(`CREATE ROLE ${ident(role)} NOLOGIN ${ALL_OFF}`));
    } catch (err) {
      // Roles belong to the whole server, so a run on another database may create it first: a unique violation or "already exists".
      if (!["23505", "42710"].includes((err as { code?: string }).code ?? "")) throw err;
    }
    [found] = await read();
  }
  if (ATTRIBUTES.some((a) => found?.[a])) await tx.unsafe(`ALTER ROLE ${ident(role)} ${ALL_OFF}`);
}

/**
 * Makes the database match `grants` in one transaction, so a failure changes nothing. A GRANT never blocks the app's reads
 * and writes, and waits at most 5 s for a lock. When everything already matches it writes nothing.
 */
export async function grantAppRole(sql: postgres.Sql, role: string = APP_ROLE, grants: AppGrants = APP_GRANTS): Promise<void> {
  await sql.begin(async (tx) => {
    await tx`set local lock_timeout = '5s'`;
    // Two grant runs on one database would fail with "tuple concurrently updated".
    await tx`select pg_advisory_xact_lock(${APP_GRANT_LOCK_KEY}::bigint)`;
    await ensureRole(tx, role);
    if ((await probeAppRole(tx, role, grants)).length === 0) return;
    const [at] = await tx<{ owner: string; db: string }[]>`select current_user::text as owner, current_database()::text as db`;
    for (const statement of appGrantStatements(role, at!.owner, at!.db, grants)) await tx.unsafe(statement);
  });
}

async function roleProblems(sql: Sql, role: string): Promise<string[]> {
  const [r] = await sql<(Record<Attribute, boolean> & { member: boolean; owns: boolean; creates: boolean; connects: boolean; uses: boolean; drizzle: boolean })[]>`
    select rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls,
      exists (select from pg_auth_members m where m.member = r.oid) as member,
      exists (select from pg_class where relowner = r.oid) or exists (select from pg_namespace where nspowner = r.oid)
        or exists (select from pg_database where datdba = r.oid) as owns,
      has_schema_privilege(r.oid, 'public', 'CREATE') as creates,
      has_database_privilege(r.oid, current_database(), 'CONNECT') as connects,
      has_schema_privilege(r.oid, 'public', 'USAGE') as uses,
      coalesce((select has_schema_privilege(r.oid, n.oid, 'USAGE') from pg_namespace n where nspname = 'drizzle'), false) as drizzle
    from pg_roles r where rolname = ${role}`;
  if (!r) return [`role ${role} does not exist`];
  const checks: [boolean, string][] = [
    ...ATTRIBUTES.map((a): [boolean, string] => [r[a], `has ${a}`]),
    [r.member, "is a member of another role"],
    [r.owns, "owns a table, schema or database"],
    [r.creates, "can create in schema public"],
    [!r.connects, "cannot connect to the database"],
    [!r.uses, "cannot use schema public"],
    [r.drizzle, "can use schema drizzle"],
  ];
  return checks.filter(([bad]) => bad).map(([, what]) => `${role} ${what}`);
}

/** Every way `role` on this database differs from `grants`, one line each; [] when it matches. Reads the catalog only, as the owner. */
export async function probeAppRole(sql: Sql, role: string = APP_ROLE, grants: AppGrants = APP_GRANTS): Promise<string[]> {
  const problems = await roleProblems(sql, role);
  if (problems[0]?.endsWith("does not exist")) return problems;
  const differs = (name: string, privilege: string, held: boolean, wanted: boolean) => {
    if (held !== wanted) problems.push(`${role} ${held ? "has" : "lacks"} ${privilege} on ${name}${held ? ", which its map does not give" : ""}`);
  };

  const tables = await sql<{ name: string; privilege: string; held: boolean }[]>`
    select c.relname as name, p as privilege, has_table_privilege(${role}::name, c.oid, p) as held
    from pg_class c cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN']) p
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') order by 1, 2`;
  for (const t of tables) differs(t.name, t.privilege, t.held, (Object.hasOwn(grants.narrowed, t.name) ? grants.narrowed[t.name]! : grants.default).some((p) => p === t.privilege));
  for (const key of Object.keys(grants.narrowed)) if (!tables.some((t) => t.name === key)) problems.push(`the map narrows ${key}, which is not a table in schema public`);

  const sequences = await sql<{ name: string; privilege: string; held: boolean }[]>`
    select c.relname as name, p as privilege, has_sequence_privilege(${role}::name, c.oid, p) as held
    from pg_class c cross join unnest(array['USAGE','SELECT','UPDATE']) p
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'S' order by 1, 2`;
  for (const s of sequences) differs(s.name, s.privilege, s.held, s.privilege !== "UPDATE");

  const future = await sql<{ kind: string; privilege: string }[]>`
    select d.defaclobjtype::text as kind, a.privilege_type as privilege from pg_default_acl d, aclexplode(d.defaclacl) a
    where d.defaclrole = current_user::regrole and d.defaclnamespace = 'public'::regnamespace and a.grantee = ${role}::regrole`;
  for (const [kind, label, wanted] of [["r", "tables", grants.default], ["S", "sequences", ["USAGE", "SELECT"]]] as const) {
    const held = future.filter((f) => f.kind === kind).map((f) => f.privilege).sort().join(", ");
    const want = [...wanted].sort().join(", ");
    if (held !== want) problems.push(`${role} gets ${held || "nothing"} on future ${label}, not ${want}`);
  }
  return problems;
}

export class AppRoleError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(`the app role does not match its grant map: ${problems.join("; ")}`);
    this.name = "AppRoleError";
  }
}

/** Grants, then proves it. Throws AppRoleError when anything still differs. */
export async function convergeAppRole(sql: postgres.Sql, role: string = APP_ROLE, grants: AppGrants = APP_GRANTS): Promise<void> {
  await grantAppRole(sql, role, grants);
  const problems = await probeAppRole(sql, role, grants);
  if (problems.length) throw new AppRoleError(problems);
}

/**
 * What Postgres stores for an ASCII `password` (SCRAM-SHA-256, RFC 5803). CREATE ROLE gets this and not the password, because
 * the text of a statement that fails goes to the server's log and into the error.
 */
function scramVerifier(password: string): string {
  const salt = randomBytes(16);
  const salted = pbkdf2Sync(password, salt, 4096, 32, "sha256");
  const key = (name: string) => createHmac("sha256", salted).update(name).digest();
  const stored = createHash("sha256").update(key("Client Key")).digest("base64");
  return `SCRAM-SHA-256$4096:${salt.toString("base64")}$${stored}:${key("Server Key").toString("base64")}`;
}

/** A login role for one migrated throwaway database, dropped with it. Only this process and the app it starts know its random password. */
export async function createRunRole(ownerUrl: string, dbName: string): Promise<{ role: string; url: string }> {
  const role = runRoleOf(dbName);
  if (!RUN_ROLE_NAME.test(role)) throw new Error(`refusing a run role for ${dbName}: only ci_* and preview_* throwaway databases and rehearsal copies get one`);
  const password = randomBytes(32).toString("hex");
  registerSecret(password);
  const sql = postgres(ownerUrl, { max: 1, onnotice: () => {} });
  try {
    await sql.unsafe(`CREATE ROLE ${ident(role)} LOGIN ${ALL_OFF} PASSWORD '${scramVerifier(password)}'`);
    await convergeAppRole(sql, role);
  } finally {
    await sql.end();
  }
  const url = new URL(ownerUrl);
  url.username = role;
  url.password = password;
  return { role, url: url.toString() };
}

/** Why the app servers on this database are not connected as `role`, or null. An idle app closes its connections after 30 s, so ask right after a request. */
export async function appLoginProblem(ownerUrl: string, role: string): Promise<string | null> {
  const sql = postgres(ownerUrl, { max: 1, onnotice: () => {} });
  try {
    const rows = await sql<{ usename: string }[]>`
      select distinct usename::text as usename from pg_stat_activity
      where datname = current_database() and application_name = 'hourglass-app' and backend_type = 'client backend'`;
    const others = rows.map((r) => r.usename).filter((u) => u !== role);
    if (others.length) return `an app server is connected as ${others.join(", ")}, not as ${role}`;
    return rows.length ? null : `no app server is connected as ${role}`;
  } finally {
    await sql.end();
  }
}

/** `appLoginProblem` for the server at `serverUrl`. Its health check opens the connection this looks for. */
export async function serverRoleProblem(ownerUrl: string, serverUrl: string, role: string): Promise<string | null> {
  await fetch(`${serverUrl}/api/health`, { signal: AbortSignal.timeout(10_000) });
  return appLoginProblem(ownerUrl, role);
}
