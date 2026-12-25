// CLK-87: every exported server action authenticates. A server action is a public endpoint: anyone can POST to it, so
// each one must reach getContext() or getSession() (@/server/context), or be listed below with the reason it need not.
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

describe("server actions", { timeout: 120_000 }, () => {
  const { actions, unauthenticated } = actionAuth(root);

  it("all call getContext or getSession, except the listed public ones", () => {
    expect(actions.length).toBeGreaterThan(30);
    const open = unauthenticated.filter((key) => !(key in PUBLIC));
    expect(open, "start the action with getContext() (or getSession()); only a signed-out flow goes in PUBLIC, with its reason").toEqual([]);
  });

  it("has no public entry left over", () => {
    expect(Object.keys(PUBLIC).filter((key) => !unauthenticated.includes(key)), "delete these from PUBLIC").toEqual([]);
  });
});

/** The walk itself, over a planted file: what it must catch, and what it must let through. */
describe("the server action walk", { timeout: 120_000 }, () => {
  const planted = actionAuth(root, {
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

  it("catches an action that never authenticates, or that it can't follow", () => {
    expect(inPlant(planted.unauthenticated)).toEqual(["listInvites", "lookalike", "onlyNamesIt", "open", "recursive", "wrapped"]);
  });

  it("sees every export, and passes one that authenticates directly or through a function of ours", () => {
    expect(inPlant(planted.actions)).toHaveLength(10);
  });
});
