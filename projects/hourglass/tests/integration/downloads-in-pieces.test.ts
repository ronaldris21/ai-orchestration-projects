// CLK-437: large downloads are sent in pieces, at the reader's pace. What both download routes share is proven here for
// each of them; whose rows and which columns a file holds is in my-entries-export.test.ts and reports-export.test.ts.
import { sql as raw } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { NextRequest } from "next/server";
import postgres from "postgres";
import { afterAll, afterEach, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { getDb, poolMax } from "@/db/client";
import * as schema from "@/db/schema";
import { DEFAULT_PREFERENCES } from "@/lib/format";
import { toCsv } from "@/lib/reports/csv";
import type { Context } from "@/server/context";
import { parseCsv } from "./helpers/parse-csv";

const current = vi.hoisted(() => ({ ctx: null as Context | null }));
const work = vi.hoisted(() => ({ databaseUses: 0, pages: 0, afterPage: null as null | (() => Promise<void>) }));
vi.mock("@/db/client", async (original) => {
  const real = await original<typeof import("@/db/client")>();
  return { ...real, getDb: () => ((work.databaseUses += 1), real.getDb()) };
});
vi.mock("@/server/entry-refs", async (original) => {
  const real = await original<typeof import("@/server/entry-refs")>();
  const eachEntryPage: typeof real.eachEntryPage = (tx, where, onPage) =>
    real.eachEntryPage(tx, where, async (page) => {
      await onPage(page);
      work.pages += 1;
      await work.afterPage?.();
    });
  return { ...real, eachEntryPage };
});
vi.mock("@/server/context", async () => {
  const { redirect } = await import("next/navigation");
  return { getContext: async () => current.ctx ?? redirect("/login") };
});

const reports = await import("@/app/(app)/reports/export/route");
const profile = await import("@/app/(app)/profile/export/route");

type Route = { path: string; route: { GET: (request: NextRequest) => Promise<Response>; HEAD: () => Response }; name: RegExp; advice: string };
const DETAILED: Route = {
  path: "/reports/export?report=detailed&from=2026-01-01&to=2026-12-31",
  route: reports,
  name: /^hourglass-detailed-2026-01-01-2026-12-31\.csv$/,
  advice: "Choose a shorter date range or add filters.",
};
const PROFILE: Route = {
  path: "/profile/export",
  route: profile,
  name: /^hourglass-my-time-entries-\d{4}-\d{2}-\d{2}\.csv$/,
  advice: "Export them in shorter date ranges from Reports, Detailed.",
};
const ROUTES = [
  ["the Detailed export", DETAILED, PROFILE],
  ["the profile download", PROFILE, DETAILED],
] as const;

const YOURS = "Your last file is still being sent. Try again when it has finished.";
const SEVERAL = "Several files are being made right now. Try again in a moment.";
const LIMIT = 25_000_000;

const sql = postgres(inject("databaseUrl"), { max: 4, onnotice: () => {} });
const db = drizzle(sql, { schema });

beforeAll(() => {
  process.env.DATABASE_URL = inject("databaseUrl");
});
afterEach(() => {
  work.afterPage = null;
});
afterAll(async () => {
  await sql.end();
});

type Person = { id: string; ws: string };

/** Someone with a workspace of their own and `count` entries of `bytes` characters, three to each start time. */
async function person(count: number, bytes = 10): Promise<Person> {
  const id = crypto.randomUUID();
  await db.insert(schema.user).values({ id, name: "Ann", email: `pieces-${id.slice(0, 8)}@example.test`, timezone: "UTC" });
  const [row] = await db.insert(schema.workspaces).values({ name: "Pieces" }).returning({ id: schema.workspaces.id });
  const ws = row!.id;
  await db.insert(schema.workspaceMembers).values({ workspaceId: ws, userId: id, role: "owner" });
  await sql`insert into time_entries (workspace_id, user_id, created_by, description, started_at, ended_at, duration_seconds)
    select ${ws}, ${id}, ${id}, rpad(n || ' ', ${bytes}::int, 'x'), t, t + interval '1 minute', 60
    from generate_series(1, ${count}::int) n, lateral (select timestamptz '2026-02-01Z' + (n / 3) * interval '5 minutes' as t) at`;
  return { id, ws };
}

function ask(who: Person | null, { path, route }: Route, signal?: AbortSignal): Promise<Response> {
  current.ctx = who && {
    user: { id: who.id, name: "Ann", email: "ann@example.test", timezone: "UTC", prefs: DEFAULT_PREFERENCES },
    workspace: { id: who.ws, name: "Acme Secret Customer" },
    role: "owner",
    sessionId: "s",
  };
  return route.GET(new NextRequest(`http://localhost${path}`, { signal }));
}

async function refused(res: Response, text: string, status = 503) {
  expect({ status: res.status, text: await res.text() }).toEqual({ status, text });
  expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
  expect(res.headers.get("content-disposition")).toBeNull();
}

describe.each(ROUTES)("%s", (_, here, there) => {
  it("keeps one open file for each person: until it is read, the next is refused before the database is asked", async () => {
    const [ann, bob] = [await person(3), await person(3)];
    const unread = await ask(ann, here);
    expect(unread.status).toBe(200);
    for (const route of [here, there]) {
      work.databaseUses = 0;
      await refused(await ask(ann, route), YOURS);
      expect(work.databaseUses).toBe(0);
    }
    expect(parseCsv(await (await ask(bob, here)).text())).toHaveLength(4);
    expect(parseCsv(await unread.text())).toHaveLength(4);
    expect(parseCsv(await (await ask(ann, here)).text())).toHaveLength(4);
  });

  it("keeps four open files for everyone together", async () => {
    const people = await Promise.all(Array.from({ length: 5 }, () => person(1)));
    const open: Response[] = [];
    for (const who of people.slice(0, 4)) open.push(await ask(who, here));
    expect(open.map((res) => res.status)).toEqual([200, 200, 200, 200]);
    work.databaseUses = 0;
    await refused(await ask(people[4]!, here), SEVERAL);
    expect(work.databaseUses).toBe(0);
    await open[0]!.body!.cancel();
    expect((await (await ask(people[4]!, here)).text()).length).toBeGreaterThan(0);
    await Promise.all(open.slice(1).map((res) => res.body!.cancel()));
  });

  it("holds no database connection while an answer waits to be read", async () => {
    const unread = await ask(await person(3), here);
    // Every connection of the pool has to be in one of these transactions at once.
    let waiting = 0;
    let allIn = () => {};
    const barrier = new Promise<void>((resolve) => (allIn = resolve));
    const free = Array.from({ length: poolMax() }, () =>
      getDb().transaction(async (tx) => {
        await tx.execute(raw`select 1`);
        if (++waiting === poolMax()) allIn();
        await barrier;
      }),
    );
    await Promise.all(free);
    await unread.body!.cancel();
  });

  it("holds 25 MB, and refuses one byte more", async () => {
    const ann = await person(125, 199_000);
    const size = async () => (await (await ask(ann, here)).arrayBuffer()).byteLength;
    const [one] = await sql<{ id: string }[]>`select id from time_entries where user_id = ${ann.id} limit 1`;
    const setOne = (length: number) => sql`update time_entries set description = repeat('x', ${length}::int) where id = ${one!.id}`;
    const room = LIMIT - (await size());
    expect(room).toBeGreaterThan(0);
    await setOne(199_000 + room);
    expect(await size()).toBe(LIMIT);
    await setOne(199_000 + room + 1);
    await refused(await ask(ann, here), `This file would be larger than 25 MB, the most one file holds. ${here.advice}`);
    await setOne(1);
    expect(await size(), "free again after the refusal").toBeLessThan(LIMIT);
  });

  it("gives the bytes and the name of one whole read, over more than one page and with equal start times", async () => {
    const ann = await person(1201);
    work.pages = 0;
    const res = await ask(ann, here);
    const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(await res.arrayBuffer());
    expect(work.pages).toBe(3);
    const rows = parseCsv(text);
    expect(text).toBe(toCsv(rows));
    const ordered = await sql<{ description: string }[]>`select description from time_entries where user_id = ${ann.id} order by started_at desc, created_at, id desc`;
    expect(rows.slice(1).map((row) => row[rows[0]!.indexOf("Description")])).toEqual(ordered.map((e) => e.description));
    expect(/filename="([^"]+)"/.exec(res.headers.get("content-disposition")!)![1]).toMatch(here.name);
    expect(res.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });

  it("leaves out what is saved while the file is being made", async () => {
    const ann = await person(700);
    work.afterPage = async () => {
      work.afterPage = null;
      await sql`update time_entries set description = 'changed' where user_id = ${ann.id}`;
      await sql`delete from time_entries where id in (select id from time_entries where user_id = ${ann.id} order by started_at limit 100)`;
    };
    const text = await (await ask(ann, here)).text();
    expect(parseCsv(text)).toHaveLength(701);
    expect(text).not.toContain("changed");
  });

  it("is free again after a file that failed, and after a connection that closed while the file was being made", async () => {
    const ann = await person(700);
    work.afterPage = () => Promise.reject(new Error("the read failed"));
    await expect(ask(ann, here)).rejects.toThrow("the read failed");

    const closed = new AbortController();
    work.pages = 0;
    work.afterPage = async () => closed.abort();
    const res = await ask(ann, here, closed.signal);
    expect(res.headers.get("content-disposition")).toBeNull();
    expect(work.pages, "the second page is not written").toBe(1);

    work.afterPage = null;
    expect(parseCsv(await (await ask(ann, here)).text())).toHaveLength(701);
  });

  it("sends a signed-out caller to /login, and makes no file for a HEAD request", async () => {
    await expect(ask(null, here)).rejects.toMatchObject({ digest: expect.stringContaining(";/login;") });
    expect(here.route.HEAD().status).toBe(405);
  });
});
