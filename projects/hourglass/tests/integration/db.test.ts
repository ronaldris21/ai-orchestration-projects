import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, describe, expect, inject, it } from "vitest";
import { appMeta } from "@/db/schema";
import { checkHealth } from "@/server/health";
import { createMigratedThrowawayDb } from "../../scripts/lib/db";

const url = inject("databaseUrl");
const sql = postgres(url, { max: 2, onnotice: () => {} });
const db = drizzle(sql);

afterAll(async () => {
  await sql.end();
});

describe("throwaway database", () => {
  it("is a fresh per-run database, not the shared testing one", () => {
    expect(inject("databaseName")).toMatch(/^ci_\d{13}_[0-9a-f]{6}$/);
  });

  it("has every committed migration applied, including app_meta", async () => {
    const applied = await sql`select count(*)::int as n from drizzle.__drizzle_migrations`;
    expect(applied[0]?.n).toBeGreaterThanOrEqual(1);

    await db.insert(appMeta).values({ key: "it-check", value: "1" });
    const rows = await db.select().from(appMeta).where(eq(appMeta.key, "it-check"));
    expect(rows).toEqual([{ key: "it-check", value: "1" }]);
  });
});

describe("a migrated throwaway database's own login role (CLK-85)", () => {
  it("connects as <database>_app, and drop() removes the role with the database", async () => {
    const made = await createMigratedThrowawayDb("ci");
    const left = () => sql`select (select count(*)::int from pg_database where datname = ${made.name}) as dbs, (select count(*)::int from pg_roles where rolname = ${made.appRole}) as roles`;
    const app = postgres(made.appUrl, { max: 1, onnotice: () => {} });
    try {
      expect(await app`select current_user::text as who, session_user::text as login`).toEqual([{ who: `${made.name}_app`, login: `${made.name}_app` }]);
      expect(await left()).toEqual([{ dbs: 1, roles: 1 }]);
    } finally {
      await app.end();
      await made.drop();
    }
    expect(await left()).toEqual([{ dbs: 0, roles: 0 }]);
  }, 225_000);
});

describe("GET /api/health against a real database", () => {
  it("returns 200 with db ok when the database answers", async () => {
    process.env.DATABASE_URL = url;
    process.env.APP_ENV = "testing";
    const { GET } = await import("@/app/api/health/route");
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ status: "ok", env: "testing", db: "ok" });
    expect(typeof body.version).toBe("string");
  });

  it("returns 503 when the database is unreachable", async () => {
    // Port 1 on localhost refuses connections: a real driver failure, not a mock.
    const dead = postgres("postgres://nobody:nothing@127.0.0.1:1/none", { max: 1, connect_timeout: 2 });
    try {
      const result = await checkHealth(
        async () => {
          await dead`select 1`;
        },
        { env: "testing", version: "test" },
      );
      expect(result.httpStatus).toBe(503);
      expect(result.body.db).toBe("unreachable");
    } finally {
      await dead.end({ timeout: 0 });
    }
  });

  it("the route itself returns 503 when DATABASE_URL points at a dead server", async () => {
    process.env.DATABASE_URL = "postgres://nobody:nothing@127.0.0.1:1/none";
    const { GET } = await import("@/app/api/health/route");
    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ status: "degraded", db: "unreachable" });
  });
});
