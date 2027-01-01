// CLK-379: getContext() refuses a request whose page shows another workspace than the session's, before anything is
// written. It runs for real here, with only the session and Next's request stubbed. "In a render" is what a real build
// has to prove (tests/e2e/two-workspaces.spec.ts): here Next's own store says the phase and React's cache() is faked.
import { and, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { ACTION_HEADER, PAGE_HEADER, WORKSPACE_CHANGED, WORKSPACE_MISSING } from "@/lib/shown-workspace";
import { createWorkspace } from "@/server/workspaces";
import { stopRequest } from "./helpers/stop-request";

// Next's request store only works when the global is there as its module loads.
await vi.hoisted(async () => {
  const { AsyncLocalStorage } = await import("node:async_hooks");
  Object.assign(globalThis, { AsyncLocalStorage });
});
const request = vi.hoisted(() => ({ headers: new Headers(), userId: "", active: "", rendering: false, memo: new Map<unknown, unknown>() }));

vi.mock("react", async (original) => {
  // React keeps a value for the length of a render, and for nothing else.
  const cache = (fn: (...args: unknown[]) => unknown) => {
    const kept = (...args: unknown[]): unknown => {
      if (!request.rendering) return fn(...args);
      if (!request.memo.has(kept)) request.memo.set(kept, fn(...args));
      return request.memo.get(kept);
    };
    return kept;
  };
  return { ...(await original<typeof import("react")>()), cache };
});
vi.mock("@/server/auth", () => ({
  getAuth: () => ({
    api: { getSession: async () => ({ user: { id: request.userId, name: "u", email: "u@example.test", timezone: "UTC" }, session: { id: "s", activeWorkspaceId: request.active } }) },
  }),
}));
vi.mock("next/headers", () => ({ headers: async () => request.headers, cookies: async () => ({ set: () => {}, delete: () => {} }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));

const { workUnitAsyncStorage } = await import("next/dist/server/app-render/work-unit-async-storage.external");
const { getContext, WorkspaceRefused } = await import("@/server/context");
const { addTagAction } = await import("@/app/(app)/tags/actions");
const { readRatesAction, removeRateAction, setCurrencyAction, setRateAction } = await import("@/app/(app)/settings/actions");
const { POST: stop } = await import("@/app/(app)/tracker/stop/route");
const { GET: exportMine } = await import("@/app/(app)/profile/export/route");
const { reportRequestError } = await import("@/instrumentation-node");

const sql = postgres(inject("databaseUrl"), { max: 4, onnotice: () => {} });
const db = drizzle(sql, { schema });
let lines: string[] = [];

beforeAll(() => {
  process.env.DATABASE_URL = inject("databaseUrl");
  vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3399");
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await sql.end();
});
afterEach(() => vi.restoreAllMocks());

/** The workspace the session is in, and another of the same person's: what a tab left behind still shows. */
let w1: string;
let w2: string;

beforeEach(async () => {
  const userId = crypto.randomUUID();
  await db.insert(schema.user).values({ id: userId, name: "u", email: `guard-${userId}@example.test` });
  w1 = await createWorkspace(db, userId, "One");
  w2 = await createWorkspace(db, userId, "Two");
  Object.assign(request, { userId, active: w1, rendering: false });
  lines = [];
  vi.spyOn(process.stderr, "write").mockImplementation((line) => (lines.push(String(line)), true));
  from(w1);
});

/** A new request, as an action of a page that shows `shown` sends it. `null`: it names none. */
function from(shown: string | null, name: string = ACTION_HEADER) {
  request.headers = new Headers(shown === null ? {} : { [name]: shown });
  request.memo.clear();
}
const refused = (digest: string) => expect.objectContaining({ name: "WorkspaceRefused", digest });
const tags = () => db.select().from(schema.tags);
const tagsOf = async () => (await tags()).filter((t) => t.workspaceId === w1 || t.workspaceId === w2);

describe("an action", () => {
  it("is refused, and writes in neither workspace, when its page shows another one than the session's", async () => {
    from(w2);
    await expect(addTagAction("Urgent")).rejects.toEqual(refused(WORKSPACE_CHANGED));
    expect(await tagsOf()).toEqual([]);
  });

  it("is refused when it does not say which workspace its page shows", async () => {
    from(null);
    await expect(addTagAction("Urgent")).rejects.toEqual(refused(WORKSPACE_MISSING));
    // The page's own header is not the action's: Next copies an action's headers onto its redirect.
    from(w1, PAGE_HEADER);
    await expect(getContext()).rejects.toEqual(refused(WORKSPACE_MISSING));
    expect(await tagsOf()).toEqual([]);
  });

  it("goes through when both agree", async () => {
    await expect(addTagAction("Urgent")).resolves.toEqual({ ok: true });
    expect(await tagsOf()).toEqual([expect.objectContaining({ workspaceId: w1, name: "Urgent" })]);
  });

  it("keeps one context: a switch between two reads does not move it", async () => {
    const first = await getContext();
    request.active = w2;
    expect(await getContext()).toBe(first);
  });

  it("is refused once the person has left the workspace its page shows", async () => {
    await db.delete(schema.workspaceMembers).where(and(eq(schema.workspaceMembers.userId, request.userId), eq(schema.workspaceMembers.workspaceId, w1)));
    await expect(addTagAction("Urgent")).rejects.toEqual(refused(WORKSPACE_CHANGED));
    expect(await tagsOf()).toEqual([]);
  });
});

// CLK-380: getContext()'s check is the only one these four have, so each is proved against the real one.
describe("the rates and the currency", () => {
  let rateId: number;

  beforeEach(async () => {
    const rate = { currency: "USD", rateMinor: 4000, effectiveFrom: new Date("2026-01-01T00:00:00Z") };
    const [mine] = await db.insert(schema.billableRates).values([{ ...rate, workspaceId: w1 }, { ...rate, workspaceId: w2 }]).returning();
    rateId = mine!.id;
  });

  /** Everything they write, in both workspaces. */
  const money = async () => ({
    rates: await db.select().from(schema.billableRates).where(inArray(schema.billableRates.workspaceId, [w1, w2])).orderBy(schema.billableRates.id),
    changes: await db.select().from(schema.workspaceCurrencyChanges).where(inArray(schema.workspaceCurrencyChanges.workspaceId, [w1, w2])),
    currencies: await db.select({ id: schema.workspaces.id, currency: schema.workspaces.currency }).from(schema.workspaces).where(inArray(schema.workspaces.id, [w1, w2])).orderBy(schema.workspaces.id),
  });
  const rateForm = (more: Record<string, string> = {}) => {
    const form = new FormData();
    for (const [name, value] of Object.entries({ rate: "50", currency: "USD", starts: "date", date: "2026-07-01", ...more })) form.set(name, value);
    return form;
  };
  const toEuro = { from: "USD", to: "EUR", confirmed: true };

  describe.each([
    ["a read of the rates", () => readRatesAction(null)],
    ["a rate save", () => setRateAction(null, rateForm())],
    ["a rate removal", () => removeRateAction(null, rateId)],
    ["a currency change", () => setCurrencyAction(toEuro)],
  ] as const)("%s", (_what, change) => {
    it.each([
      ["another workspace", (): string | null => w2, WORKSPACE_CHANGED],
      ["no workspace", (): string | null => null, WORKSPACE_MISSING],
    ] as const)("is refused from a page that names %s, and saves nothing in either workspace", async (_shown, shown, digest) => {
      const before = await money();
      from(shown());
      await expect(change()).rejects.toEqual(refused(digest));
      expect(await money()).toEqual(before);
    });
  });

  it("goes into the session's workspace when the page shows it, whatever else the call says", async () => {
    const before = await money();
    await expect(setRateAction(null, rateForm({ workspaceId: w2 }))).resolves.toMatchObject({ ok: true });
    await expect(removeRateAction(null, rateId)).resolves.toMatchObject({ ok: true });
    // A page from before this ticket sends one key more to the currency change: it is answered, not followed.
    await expect(setCurrencyAction({ ...toEuro, workspaceId: w1 })).resolves.toMatchObject({ code: "invalid" });
    await expect(setCurrencyAction(toEuro)).resolves.toEqual({ ok: true });

    const after = await money();
    const of = (workspaceId: string, rows: typeof after.rates) => rows.filter((row) => row.workspaceId === workspaceId);
    expect(of(w1, after.rates).map((row) => [row.rateMinor, row.replacedAt !== null])).toEqual([[4000, true], [5000, false]]);
    expect(of(w2, after.rates)).toEqual(of(w2, before.rates));
    expect(after.changes).toEqual([expect.objectContaining({ workspaceId: w1, toCurrency: "EUR" })]);
    expect(after.currencies).toEqual(expect.arrayContaining([{ id: w1, currency: "EUR" }, { id: w2, currency: "USD" }]));
  });
});

describe("action or render", () => {
  const inPhase = <T>(phase: "action" | "render" | "after", run: () => T): T => workUnitAsyncStorage.run({ type: "request", phase } as never, run);

  it.each(["action", "after"] as const)("asks for the header in the %s phase", async (phase) => {
    from(null);
    await expect(inPhase(phase, () => getContext())).rejects.toEqual(refused(WORKSPACE_MISSING));
  });

  it("asks for the header with no request store at all", async () => {
    from(null);
    request.rendering = true;
    await expect(getContext()).rejects.toEqual(refused(WORKSPACE_MISSING));
  });

  it("asks for the header when only Next says render: work an action left running after its answer", async () => {
    from(null);
    await expect(inPhase("render", () => getContext())).rejects.toEqual(refused(WORKSPACE_MISSING));
  });

  it("asks for it when only React's cache() says render", async () => {
    from(null);
    request.rendering = true;
    await expect(inPhase("action", () => getContext())).rejects.toEqual(refused(WORKSPACE_MISSING));
  });

  it("lets a render pass without one, and never gives it the context the action kept", async () => {
    await getContext();
    request.active = w2;
    // The same request, now drawing the page: W2 as a whole.
    request.rendering = true;
    const drawn = await inPhase("render", () => getContext());
    expect(drawn.workspace.id).toBe(w2);
  });

  it("refuses a page read that names another workspace than the session's, and passes one that names it or none", async () => {
    request.rendering = true;
    const read = () => inPhase("render", () => getContext());
    from(w2, PAGE_HEADER);
    await expect(read()).rejects.toEqual(refused(WORKSPACE_CHANGED));
    from(w1, PAGE_HEADER);
    await expect(read()).resolves.toMatchObject({ workspace: { id: w1 } });
    // An action's header says nothing about a read.
    from(w2);
    await expect(read()).resolves.toMatchObject({ workspace: { id: w1 } });
  });
});

describe("the Stop route", () => {
  async function running() {
    const [entry] = await db.insert(schema.timeEntries).values({ workspaceId: w1, userId: request.userId, startedAt: new Date(Date.now() - 600_000) }).returning();
    return entry!;
  }

  it.each([
    ["another workspace", (): string | null => w2, WORKSPACE_CHANGED, 0],
    ["no workspace", (): string | null => null, WORKSPACE_MISSING, 1],
  ] as const)("answers 409 to a page that names %s, leaves the timer running, and logs only a missing name", async (_what, shown, digest, logged) => {
    const entry = await running();
    const sent = stopRequest({ id: entry.id, agoMs: 0, sentAt: Date.now() });
    from(shown());
    for (const [key, value] of sent.headers) request.headers.set(key, value);
    const response = await stop(sent);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ ok: false, digest });
    expect((await db.select().from(schema.timeEntries).where(eq(schema.timeEntries.id, entry.id)))[0]!.endedAt).toBeNull();
    expect(lines).toHaveLength(logged);
  });
});

describe("a download", () => {
  const download = (query: string) => {
    from(null);
    const req = new Request(`http://localhost/profile/export${query}`);
    return exportMine(Object.assign(req, { nextUrl: new URL(req.url) }) as never);
  };

  it("takes the workspace of its address, and answers 409 in words when that is not the session's", async () => {
    const other = await download(`?workspace=${w2}`);
    expect([other.status, await other.text()]).toEqual([409, "This link is for a workspace you are not in now. Open your profile again and download from there."]);
    const unnamed = await download("");
    expect([unnamed.status, await unnamed.text()]).toEqual([409, "This link doesn't say which workspace it is for. Open your profile and download from there."]);
    const long = await download(`?workspace=${"x".repeat(200)}`);
    expect(long.status).toBe(409);
    expect((await download(`?workspace=${w1}`)).status).toBe(200);
  });
});

describe("the log", () => {
  const report = (err: unknown) => reportRequestError(err, { path: "/tags", method: "POST", headers: {} }, { routePath: "/(app)/tags", routeType: "action" });

  it("gets no line for another workspace, and one for each request that names none", async () => {
    await report(new WorkspaceRefused(w2));
    expect(lines).toEqual([]);
    await report(new WorkspaceRefused(null));
    await report(new WorkspaceRefused(null));
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0]!)).toMatchObject({ digest: WORKSPACE_MISSING });
  });
});
