import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { myDeletionPlan, type OwnedWorkspace } from "@/server/account-deletion";
import { getSession } from "@/server/context";
import { listDeletedWorkspaces } from "@/server/workspace-deletion";
import { DeleteAccountForm } from "./delete-account-form";

export const metadata: Metadata = { title: "Delete your account" };

const LINK = "font-medium text-primary underline underline-offset-4";

// Every sentence here says what src/server/account-deletion.ts does. Change them together, with src/config/legal.ts.

function Workspaces({ id, title, rows, children }: { id: string; title: string; rows: { id: string; name: string; note?: string }[]; children?: React.ReactNode }) {
  if (rows.length === 0) return null;
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2 text-sm leading-6">
      <h2 id={id} className="font-semibold">
        {title}
      </h2>
      <ul className="flex list-disc flex-col gap-1 pl-5">
        {rows.map((w) => (
          <li key={w.id} data-workspace-id={w.id} className="wrap-anywhere">
            {w.name}
            {w.note}
          </li>
        ))}
      </ul>
      {children}
    </section>
  );
}

const howMany = (others: number) => (others === 1 ? ": 1 other person works there." : `: ${others} other people work there.`);

function Blocked({ rows }: { rows: OwnedWorkspace[] }) {
  return (
    <Workspaces id="blocked" title="First, sort out the workspaces you share" rows={rows.map((w) => ({ ...w, note: howMany(w.others) }))}>
      <p>
        You own {rows.length === 1 ? "this workspace" : "these workspaces"}, so your account can’t be deleted yet. Switch to the workspace, then delete it in{" "}
        <Link href="/settings" className={LINK}>
          Settings
        </Link>
        , or remove the other people in{" "}
        <Link href="/team" className={LINK}>
          Team
        </Link>{" "}
        and it is deleted with your account. Either way, the time everybody recorded in it is deleted too.
      </p>
    </Workspaces>
  );
}

export default async function DeleteAccountPage() {
  const session = await getSession();
  if (!session) redirect(`/login?next=${encodeURIComponent("/account/delete")}`);
  const [{ blocking, goes, stays }, deleted] = await Promise.all([myDeletionPlan(session), listDeletedWorkspaces(session)]);
  return (
    <>
      <h1 className="text-xl font-semibold">Delete your account</h1>
      <p className="text-sm leading-6 wrap-anywhere">
        You are deleting the account of <strong>{session.user.email}</strong>.
      </p>
      <DeleteAccountForm listed={{ account: session.user.id, goes: goes.map((w) => w.id) }} blocked={blocking.length > 0 && <Blocked rows={blocking} />}>
        <p className="text-sm leading-6">
          <strong>This can’t be undone.</strong> Your name, email, password and settings are deleted at once, and you are signed out everywhere.
        </p>
        <Workspaces id="goes" title="Deleted with everything in them" rows={goes} />
        <Workspaces id="deleted" title="Already deleted, and can then no longer be restored" rows={deleted} />
        <Workspaces id="stays" title="Your time entries stay with the team in" rows={stays}>
          <p>They are shown as from a deleted person. What you wrote in the descriptions stays too: change it first if you need to.</p>
        </Workspaces>
        {goes.length + stays.length > 0 && (
          <p className="text-sm leading-6">
            Want a copy of your time entries?{" "}
            <Link href="/profile#your-data" className={LINK}>
              Download them in Profile
            </Link>{" "}
            first, one workspace at a time.
          </p>
        )}
      </DeleteAccountForm>
    </>
  );
}
