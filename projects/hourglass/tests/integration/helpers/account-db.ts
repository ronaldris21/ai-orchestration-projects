// A migrated database of its own for the tests that delete accounts (CLK-447): they read every table whole, so no other
// test file may write beside them. The app connects as the app role. A test file mocks `next/headers` itself.
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "@/db/schema";
import { DEFAULT_PREFERENCES } from "@/lib/format";
import { getDb } from "@/db/client";
import { deleteMyAccount, type Listed, planAccountDeletion } from "@/server/account-deletion";
import { getAuth } from "@/server/auth";
import type { Context, Session } from "@/server/context";
import { createLoginGuard } from "@/server/rate-limit";
import { createMigratedThrowawayDb } from "../../../scripts/lib/db";

export const PASSWORD = "correct horse battery";

export type Person = { id: string; name: string; email: string };
export type Device = { headers: Headers; session: Session };
export type AccountDb = Awaited<ReturnType<typeof openAccountDb>>;

export async function openAccountDb() {
  const own = await createMigratedThrowawayDb("ci");
  Object.assign(process.env, { DATABASE_URL: own.appUrl, APP_ENV: "testing", BETTER_AUTH_SECRET: "delete-account-test-secret-0123456789", BETTER_AUTH_URL: "http://localhost:3397" });
  const sql = postgres(own.url, { max: 6, onnotice: () => {} });
  const close = async () => {
    await sql.end();
    await own.drop();
  };
  return { sql, db: drizzle(sql, { schema }), close };
}

/** `seconds` ago on a whole second, as the app stores every start. */
export const secondsAgo = (seconds: number) => new Date((Math.floor(Date.now() / 1000) - seconds) * 1000);

let counter = 0;
/** Signed up through the app, with no workspace and no session. */
export async function signUp({ sql }: Pick<AccountDb, "sql">, name: string, email = `${name.split(" ")[0]!.toLowerCase()}-${counter++}@example.test`): Promise<Person> {
  const { user } = await getAuth().api.signUpEmail({ body: { name, email, password: PASSWORD, timezone: "UTC" } });
  await sql`delete from session where user_id = ${user.id}`;
  return { id: user.id, name, email };
}

export async function signIn({ email }: Person): Promise<Device> {
  const res = await getAuth().api.signInEmail({ body: { email, password: PASSWORD }, returnHeaders: true });
  const headers = new Headers({
    cookie: res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; "),
  });
  const got = await getAuth().api.getSession({ headers });
  if (!got) throw new Error("no session");
  return { headers, session: { user: { id: got.user.id, name: got.user.name, email: got.user.email, timezone: "UTC", prefs: DEFAULT_PREFERENCES }, sessionId: got.session.id, activeWorkspaceId: null } };
}

/** What the page lists for this person now, as its form sends it. */
export const listedFor = async ({ session }: Device): Promise<Listed> => ({
  account: session.user.id,
  goes: (await planAccountDeletion(getDb(), session.user.id)).goes.map((w) => w.id),
});

/** Opens the page and presses the button, or presses it on a page opened before (`listed`). A guard of its own for each call, so that no test delays another. */
export const deleteAccount = async (d: Device, password = PASSWORD, { listed, ...deps }: Partial<Parameters<typeof deleteMyAccount>[3]> & { listed?: Listed } = {}) =>
  deleteMyAccount(d.session, password, listed ?? (await listedFor(d)), { headers: d.headers, ip: null, guard: createLoginGuard(), ...deps });

export const contextOf = (p: Person, workspaceId: string, role: Context["role"]): Context => ({
  user: { id: p.id, name: p.name, email: p.email, timezone: "UTC", prefs: DEFAULT_PREFERENCES },
  workspace: { id: workspaceId, name: "w" },
  role,
  sessionId: "s",
});

type Row = Record<string, unknown>;
/** Every row of every table in `public`, as Postgres prints it. */
export type Snapshot = Record<string, string[]>;

export async function snapshot(sql: postgres.Sql): Promise<Snapshot> {
  const tables = await sql<{ name: string }[]>`select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1`;
  const out: Snapshot = {};
  for (const { name } of tables) out[name] = (await sql<{ row: string }[]>`select to_jsonb(t)::text as row from ${sql(name)} t order by 1`).map((r) => r.row);
  return out;
}

function without(rows: string[], others: string[]): Row[] {
  const left = [...others];
  return rows.filter((row) => {
    const at = left.indexOf(row);
    if (at >= 0) left.splice(at, 1);
    return at < 0;
  }).map((row) => JSON.parse(row) as Row);
}

/** The rows only `before` has and the rows only `after` has, by table. A table that is the same is left out. */
export function changes(before: Snapshot, after: Snapshot): Record<string, { gone: Row[]; came: Row[] }> {
  const all = Object.keys({ ...before, ...after }).map((table) => {
    const [was, is] = [before[table] ?? [], after[table] ?? []];
    return [table, { gone: without(was, is), came: without(is, was) }] as const;
  });
  return Object.fromEntries(all.filter(([, { gone, came }]) => gone.length + came.length > 0));
}

/** `table.column` of every value, of any type, that holds `text` in any case. */
export function holding(snap: Snapshot, text: string): string[] {
  const needle = text.toLowerCase();
  const found = Object.entries(snap).flatMap(([table, rows]) =>
    rows.flatMap((row) =>
      Object.entries(JSON.parse(row) as Row)
        .filter(([, value]) => JSON.stringify(value).toLowerCase().includes(needle))
        .map(([column]) => `${table}.${column}`),
    ),
  );
  return [...new Set(found)].sort();
}
