// CLK-87: every exported server action authenticates. A server action is a public endpoint: anyone can POST to it, so
// each one must reach getContext() or getSession() (@/server/context), or be listed below with the reason it need not.
// CLK-425: every write handler of a route file checks the caller's origin and session too. Next compares the origin for
// server actions only, so a route calls ownOrigin() (@/lib/app-origin) itself.
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { actionAuth } from "./support/action-auth";

const root = join(import.meta.dirname, "../..");

/** The actions a signed-out caller may reach. */
const PUBLIC: Record<string, string> = {
  "src/app/(auth)/actions.ts:signUp": "creates the account: there is no session yet",
  "src/app/(auth)/actions.ts:logIn": "creates the session",
  "src/app/(auth)/actions.ts:logOut": "ends whatever session there is, and must work when it has already expired",
  "src/app/(app)/actions.ts:clearPasswordChangedFlash": "deletes only the caller's own display cookie (CLK-165)",
};

/** The checks a POST, PUT, PATCH or DELETE handler goes without: one entry for each. */
const OPEN_ROUTES: Record<string, string> = {
  "src/app/api/billing/webhook/[provider]/route.ts:POST:origin": "called by the payment provider, which sends no Origin; the signature is the check (CLK-457)",
  "src/app/api/billing/webhook/[provider]/route.ts:POST:session": "called by the payment provider, which has no session; the signature is the check (CLK-457)",
  "src/app/api/csp-report/route.ts:POST:origin": "the browser sends CSP reports by itself, not a form or script of ours",
  "src/app/api/csp-report/route.ts:POST:session": "signed-out pages report too; it stores nothing and logs a bounded, rate-limited line (CLK-168)",
};

const unlisted = (found: string[], list: Record<string, string>) => found.filter((key) => !(key in list));
const leftOver = (found: string[], list: Record<string, string>) => Object.keys(list).filter((key) => !found.includes(key));

const real = actionAuth(root);

describe("server actions", { timeout: 120_000 }, () => {
  const { actions, unauthenticated } = real;

  it("all call getContext or getSession, except the listed public ones", () => {
    expect(actions.length).toBeGreaterThan(30);
    const open = unauthenticated.filter((key) => !(key in PUBLIC));
    expect(open, "start the action with getContext() (or getSession()); only a signed-out flow goes in PUBLIC, with its reason").toEqual([]);
  });

  it("has no public entry left over", () => {
    expect(Object.keys(PUBLIC).filter((key) => !unauthenticated.includes(key)), "delete these from PUBLIC").toEqual([]);
  });
});

describe("route write handlers", () => {
  it("all check the caller's origin and session, except the listed ones", () => {
    expect(real.handlers).toContain("src/app/(app)/tracker/stop/route.ts:POST");
    const open = unlisted(real.unchecked, OPEN_ROUTES);
    expect(open, "call ownOrigin() and getContext() (or getSession()) in the handler; OPEN_ROUTES takes a route that cannot, with its reason").toEqual([]);
  });

  it("are all in a form the walk can read", () => {
    expect(real.unreadable, "export each handler of the route file by name: no `export *`, `export =` or module.exports").toEqual([]);
  });

  it("has no open entry left over, for a check since added or a file since removed", () => {
    expect(leftOver(real.unchecked, OPEN_ROUTES), "delete these from OPEN_ROUTES").toEqual([]);
  });
});

/** The walk itself, over planted files: what it must catch, and what it must let through. */
describe("the server action and route walk", { timeout: 120_000 }, () => {
  const checked = `async (request: Request) => {
    if (!ownOrigin(request.headers.get("origin"), process.env)) return new Response(null, { status: 403 });
    await getContext();
    return new Response();
  }`;
  const imports = `import { ownOrigin } from "@/lib/app-origin";\nimport { getContext } from "@/server/context";\n`;
  const planted = actionAuth(root, {
    "src/server/plant-handlers.ts": `${imports}
      export const POST = ${checked};
      export async function PATCH() { return new Response(); }`,
    "src/app/plant/neither/route.ts": `export async function POST() { return new Response(); }`,
    "src/app/plant/session-only/route.ts": `${imports}
      export async function PUT() { await getContext(); return new Response(); }`,
    "src/app/plant/origin-only/route.ts": `${imports}
      export async function PATCH(request: Request) { return new Response(null, { status: ownOrigin(request.headers.get("origin"), process.env) ? 204 : 403 }); }`,
    "src/app/plant/forms/route.ts": `${imports}
      export const POST = ${checked};
      const handler = ${checked};
      const bare = async () => new Response();
      export { handler as PUT, bare as DELETE };`,
    "src/app/plant/from/route.ts": `export { POST, PATCH } from "@/server/plant-handlers";`,
    "src/app/plant/wrapped/route.ts": `${imports}
      const wrap = <T,>(fn: T) => fn;
      export const POST = wrap(${checked});`,
    "src/app/plant/catch-all/route.ts": `import { toNextJsHandler } from "better-auth/next-js";
      import { getAuth } from "@/server/auth";
      export const { GET, POST } = toNextJsHandler(getAuth());`,
    "src/app/plant/missing/route.ts": `export { POST } from "./not-there";`,
    "src/app/plant/script/route.js": `export async function DELETE() { return new Response(); }`,
    "src/app/plant/read/route.ts": `export async function GET() { return new Response(); }`,
    "src/app/plant/star/route.ts": `export * from "@/server/plant-handlers";`,
    "src/app/plant/common/route.js": `export async function GET() { return new Response(); }
      module.exports.POST = async () => new Response();`,
    "src/app/plant/assigned/route.ts": `const handlers = { POST: async () => new Response() };
      export = handlers;`,
    "src/app/plant/none/route.ts": `export const dynamic = "force-dynamic";`,
    "src/app/plant/actions.ts": `"use server";
      import { headers } from "next/headers";
      import { getContext as who, getSession } from "@/server/context";
      import { listInvites } from "@/server/members";
      import { restoreEntry } from "@/server/time-entries";
      const wrap = <T,>(fn: T) => fn;
      const getContext = async () => ({});
      async function local() { return (await who()).workspace.id; }
      async function loops(n: number): Promise<number> { return n ? loops(n - 1) : 0; }
      export async function open() { return (await headers()).get("cookie"); }
      export async function lookalike() { return getContext(); }
      export async function onlyNamesIt() { return who; }
      export async function recursive() { return loops(1); }
      export const wrapped = wrap(async () => who());
      export async function direct() { return who(); }
      export const arrow = async () => getSession();
      export async function throughALocal() { return local(); }
      export async function throughTheServer(id: string) { return restoreEntry(id); }
      export { listInvites };
    `,
  });
  const inPlant = (keys: string[]) => keys.filter((k) => k.startsWith("src/app/plant/")).map((k) => k.split(":")[1]).sort();
  const routes = (keys: string[]) => keys.filter((k) => k.startsWith("src/app/plant/")).map((k) => k.replace("src/app/plant/", "")).sort();
  const both = (handler: string) => [`${handler}:origin`, `${handler}:session`];

  it("catches an action that never authenticates, or that it can't follow", () => {
    expect(inPlant(planted.unauthenticated)).toEqual(["listInvites", "lookalike", "onlyNamesIt", "open", "recursive", "wrapped"]);
  });

  it("sees every export, and passes one that authenticates directly or through a function of ours", () => {
    expect(inPlant(planted.actions)).toHaveLength(10);
  });

  it("fails a write handler that lacks either check, or that it can't follow, however it is exported", () => {
    const open = routes(unlisted(planted.unchecked, OPEN_ROUTES)).filter((k) => !/^(star|common|assigned)\//.test(k));
    expect(open).toEqual(
      [
        ...both("catch-all/route.ts:POST"),
        ...both("forms/route.ts:DELETE"),
        ...both("from/route.ts:PATCH"),
        ...both("missing/route.ts:POST"),
        ...both("neither/route.ts:POST"),
        "origin-only/route.ts:PATCH:session",
        ...both("script/route.js:DELETE"),
        "session-only/route.ts:PUT:origin",
        ...both("wrapped/route.ts:POST"),
      ].sort(),
    );
  });

  it("passes a handler with both checks, and asks nothing of a read", () => {
    const passed = routes(planted.handlers).filter((handler) => !routes(planted.unchecked).some((k) => k.startsWith(`${handler}:`)));
    expect(passed.filter((k) => !/^(star|common|assigned)\//.test(k))).toEqual(["forms/route.ts:POST", "forms/route.ts:PUT", "from/route.ts:POST"]);
    expect(routes(planted.handlers)).not.toContain("read/route.ts:GET");
  });

  it("fails a route file whose exports it can't list", () => {
    expect(routes(planted.unreadable)).toEqual(["assigned/route.ts", "common/route.js", "none/route.ts", "star/route.ts"]);
  });

  it("fails an open entry whose file is gone", () => {
    const gone = "src/app/api/removed/route.ts:POST:origin";
    expect(leftOver(planted.unchecked, { [gone]: "a reason" })).toEqual([gone]);
  });
});
