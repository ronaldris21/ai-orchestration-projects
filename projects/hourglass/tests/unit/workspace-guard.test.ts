// CLK-379: a new write can't go without the check that keeps a tab left behind out of another workspace. Every server
// action and route handler calls getContext() (@/server/context), or is listed here with the reason it need not; the
// other ways to a workspace stay where they are; and no form posts a checked action before the scripts load.
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { NOT_IN_RELEASE_GATE } from "../e2e/release-gate";
import { workspaceGuard } from "./support/workspace-guard";

const root = join(import.meta.dirname, "../..");

/** What may be done from a page that shows another workspace than the session's, and why. */
const NO_WORKSPACE: Record<string, string> = {
  "src/app/(app)/actions.ts:switchWorkspace": "how a person gets to the workspace they want, from any tab",
  "src/app/(app)/actions.ts:restoreWorkspaceAction": "a deleted workspace is nobody's current one: the row names it, and its owner's membership is checked under lock",
  "src/app/(app)/actions.ts:createWorkspaceAction": "makes a new workspace: it writes in none that exists",
  "src/app/(app)/actions.ts:acceptInviteAction": "joins the workspace the invite names: its token says which, not the page",
  "src/app/(app)/actions.ts:updateProfile": "the person's own name, time zone and formats, in no workspace",
  "src/app/(app)/actions.ts:changePasswordAction": "the person's own password",
  "src/app/(app)/actions.ts:clearPasswordChangedFlash": "deletes only the caller's own display cookie (CLK-165)",
  "src/app/(app)/actions.ts:logOutOtherDevicesAction": "the person's own sessions",
  "src/app/(app)/tracker/actions.ts:findMyTimerAction": "reads only the caller's own timer, to say where it runs after a refused Stop",
  "src/app/account/actions.ts:deleteAccountAction": "the person's own account, and it must work without any workspace",
  "src/app/(auth)/actions.ts:signUp": "there is no session yet",
  "src/app/(auth)/actions.ts:logIn": "there is no session yet",
  "src/app/(auth)/actions.ts:logOut": "ending the session must work from any tab",
  "src/app/(app)/profile/export/route.ts:HEAD": "only refuses",
  "src/app/(app)/reports/export/route.ts:HEAD": "only refuses",
  "src/app/api/billing/webhook/[provider]/route.ts:POST": "called by the payment provider, which has no session; whose subscription it is comes from our own table",
  "src/app/api/csp-report/route.ts:POST": "browsers report by themselves; it stores nothing",
  "src/app/api/health/route.ts:GET": "no session and no workspace",
  "src/app/api/mailbox/route.ts:GET": "the test mailbox: messages belong to an address, and it is a 404 in production",
  "src/app/api/session/renew/route.ts:POST": "renews the person's own login, and has to work from any tab",
};

/** Who may reach a workspace without getContext()'s check, and why. Keys are the ones the walk prints. */
const OTHER_WAYS: Record<string, string> = {
  "activeWorkspaceId:src/db/schema/auth.ts": "the session table's column",
  "activeWorkspaceId:src/server/account.ts": "the switch, create and join actions set it",
  "activeWorkspaceId:src/server/auth.ts": "declares the session field",
  "activeWorkspaceId:src/server/context.ts": "getContext() itself",
  "activeWorkspaceId:src/server/error-context.ts": "the ids on an error's log line",
  "activeWorkspaceId:src/server/last-workspace.ts": "login opens the remembered workspace, only for a member of it (CLK-400)",
  "activeWorkspaceId:src/server/my-timer.ts": "a read, moved from account.ts: says whether the person's own running timer is in the workspace they are in",
  "activeWorkspaceId:src/server/workspaces.ts": "resolves the membership behind it",
  "getOptionalContext:src/app/welcome/page.tsx": "a read: does the person have a workspace at all",
  "getOptionalContext:src/server/context.ts": "getContext() itself",
  "resolveMembership:src/server/context.ts": "getContext() itself",
  "resolveMembership:src/server/error-context.ts": "the ids on an error's log line",
  "resolveMembership:src/server/my-timer.ts": "a read, moved from account.ts: says whether the person's own running timer is in the workspace they are in",
  "resolveMembership:src/server/workspaces.ts": "declares it",
};

const unlisted = (found: string[], list: Record<string, string>) => found.filter((key) => !(key in list));
const leftOver = (found: string[], list: Record<string, string>) => Object.keys(list).filter((key) => !found.includes(key));

const real = workspaceGuard(root);

describe("the workspace check on writes", { timeout: 120_000 }, () => {
  it("is made by every server action and route handler, except the listed ones", () => {
    expect(real.entries.length).toBeGreaterThan(35);
    expect(real.entries).toContain("src/app/(app)/tracker/stop/route.ts:POST");
    expect(unlisted(real.unguarded, NO_WORKSPACE), "call getContext() before anything is written; NO_WORKSPACE takes one that truly acts in no workspace, with its reason").toEqual([]);
  });

  it("is not gone around: no new reader of the session's workspace", () => {
    expect(unlisted(real.otherWays, OTHER_WAYS), "take the workspace from getContext(); OTHER_WAYS takes a file that cannot, with its reason").toEqual([]);
  });

  it("is not lost by a form that posts before the scripts load", () => {
    // One that needs no workspace needs no header either.
    const handed = real.handedToForms.filter(({ action }) => !(action in NO_WORKSPACE));
    expect(handed, "give the form a client function that calls the action: a server action posted by the browser carries no header and is refused").toEqual([]);
  });

  it("has no listed entry left over", () => {
    expect(leftOver(real.unguarded, NO_WORKSPACE), "delete these from NO_WORKSPACE").toEqual([]);
    expect(leftOver(real.otherWays, OTHER_WAYS), "delete these from OTHER_WAYS").toEqual([]);
  });

  // Only a real build shows whether an action is told from a render, so the deploy's release gate runs these.
  it("is proved on every release: the two-workspace spec is in the release gate", () => {
    expect(Object.keys(NOT_IN_RELEASE_GATE)).not.toContain("two-workspaces.spec.ts");
  });
});

describe("the walk itself", { timeout: 120_000 }, () => {
  const planted = workspaceGuard(root, {
    // Under src/server, which exists: the compiler only follows an import into a directory it can see.
    "src/server/plant-actions.ts": `"use server";
      import { getContext, getSession } from "@/server/context";
      export async function guarded(id: string) { await getContext(); return id; }
      export async function noParameters() { return 1; }
      export async function sessionOnly() { return (await getSession())?.activeWorkspaceId; }`,
    "src/app/plant/write/route.ts": `export async function POST() { return new Response(); }`,
    "src/app/plant/form.tsx": `"use client";
      import { useActionState } from "react";
      import { guarded, noParameters, sessionOnly } from "@/server/plant-actions";
      export function Form({ id }: { id: string }) {
        useActionState(guarded, undefined);
        useActionState(async () => guarded(id), undefined);
        return (
          <>
            <form action={noParameters} />
            <form action={() => void sessionOnly()} />
            <form><button formAction={sessionOnly.bind(null)} /></form>
          </>
        );
      }`,
  });
  const inPlant = (keys: string[]) => keys.filter((k) => k.includes("/plant")).map((k) => k.replace(/^src\/(app\/plant|server)\//, ""));

  it("catches an action or a route handler without the call, whatever it reads instead", () => {
    expect(inPlant(planted.unguarded).sort()).toEqual(["plant-actions.ts:noParameters", "plant-actions.ts:sessionOnly", "write/route.ts:POST"]);
    expect(inPlant(planted.entries)).toHaveLength(4);
  });

  it("catches the session's workspace read somewhere new", () => {
    expect(planted.otherWays).toContain("activeWorkspaceId:src/server/plant-actions.ts");
  });

  it("catches an action handed to a form itself, and lets a client function through", () => {
    const handed = planted.handedToForms.filter((h) => h.form === "src/app/plant/form.tsx").map((h) => h.action.split(":")[1]);
    expect(handed).toEqual(["guarded", "noParameters", "sessionOnly"]);
  });

  it("fails a listed entry that is gone", () => {
    const gone = "src/app/(app)/actions.ts:removed";
    expect(leftOver(planted.unguarded, { [gone]: "a reason" })).toEqual([gone]);
  });
});
