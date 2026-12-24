"use client";

import { CircleCheck } from "lucide-react";
import { useActionState, useState, useSyncExternalStore, type ComponentProps } from "react";
import { useFormStatus } from "react-dom";
import { changeMemberRole, inviteMember, keepInviteAction, removeMemberAction, revokeInviteAction } from "@/app/(app)/actions";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, type ConfirmRequest } from "@/components/ui/confirm-dialog";
import { FormError, Input, Label, NativeSelect } from "@/components/ui/input";

export function InviteForm() {
  const [state, action, pending] = useActionState(inviteMember, undefined);
  const origin = useSyncExternalStore(
    () => () => {},
    () => window.location.origin,
    () => "",
  );
  const link = state?.inviteToken ? `${origin}/invite/${state.inviteToken}` : null;
  return (
    <section aria-label="Invite a member" className="@container rounded-lg border bg-card p-5 shadow-xs">
      <form action={action} aria-busy={pending || undefined} className="grid gap-4 @[640px]:grid-cols-[minmax(0,1fr)_8.75rem_auto] @[640px]:items-end">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="invite-email">Add new member</Label>
          <Input id="invite-email" name="email" type="email" placeholder="name@company.com" required className="min-w-60" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="invite-role">Role</Label>
          <NativeSelect id="invite-role" name="role" defaultValue="member" className="w-full">
            <option value="member">Member</option>
            <option value="admin">Admin</option>
          </NativeSelect>
        </div>
        <Button type="submit" size="lg" pending={pending} className="w-full @[640px]:w-24">
          Invite
        </Button>
      </form>
      <p className="mt-3 text-xs text-muted-foreground">Admins manage clients, projects, tags and the team. Members track time.</p>
      <div className="mt-3 flex flex-col gap-2 empty:mt-0">
        <FormError message={state?.error} />
        {link && (
          <div className="flex flex-col gap-2 rounded-md border bg-card p-3 text-sm" role="status">
            <p className="flex items-center gap-2">
              <CircleCheck className="size-4 shrink-0 text-success" aria-hidden />
              {state?.ok}
            </p>
            <code data-testid="invite-link" className="rounded-md bg-muted px-2 py-1.5 text-xs break-all select-all">
              {link}
            </code>
          </div>
        )}
      </div>
    </section>
  );
}

type MemberProps = { userId: string; name: string; role: "admin" | "member"; self: boolean; workspaceName: string; sentInvites: number };

/** What a dialog adds when this person's pending invites will stop working. */
function invitesThatStop(count: number, sender: "you" | "they"): string {
  if (count === 0) return "";
  if (count === 1) return ` 1 pending invite ${sender} sent stops working until an owner or admin keeps it.`;
  return ` ${count} pending invites ${sender} sent stop working until an owner or admin keeps them.`;
}

type MemberAct = (form: FormData) => Promise<{ error?: string } | undefined>;

/** A confirm request whose action runs against this member: it gets a form with `userId` set. */
function confirmFor(userId: string, request: Omit<ConfirmRequest, "run">, act: MemberAct): ConfirmRequest {
  return {
    ...request,
    run: async () => {
      const form = new FormData();
      form.set("userId", userId);
      return (await act(form))?.error ?? null;
    },
  };
}

export function MemberActions(props: MemberProps) {
  return props.self ? <SelfActions {...props} /> : <OtherMemberActions {...props} />;
}

function SelfActions({ userId, workspaceName, sentInvites }: MemberProps) {
  const [asking, setAsking] = useState<ConfirmRequest | null>(null);
  const stepDown: MemberAct = (form) => {
    form.set("role", "member");
    return changeMemberRole(undefined, form);
  };
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() =>
          setAsking(
            confirmFor(
              userId,
              {
                title: "Step down to member?",
                description: `You'll no longer be able to manage the team. The owner or an admin can make you an admin again.${invitesThatStop(sentInvites, "you")}`,
                confirmLabel: "Step down",
              },
              stepDown,
            ),
          )
        }
      >
        Step down to member
      </Button>
      <Button
        type="button"
        variant="destructive"
        size="sm"
        onClick={() =>
          setAsking(
            confirmFor(
              userId,
              {
                title: `Leave ${workspaceName}?`,
                description: `You'll lose access to its time entries and reports until someone invites you again.${invitesThatStop(sentInvites, "you")}`,
                confirmLabel: "Leave workspace",
              },
              (form) => removeMemberAction(undefined, form),
            ),
          )
        }
      >
        Leave workspace
      </Button>
      <ConfirmDialog request={asking} onClose={() => setAsking(null)} />
    </div>
  );
}

function OtherMemberActions({ userId, name, role, workspaceName, sentInvites }: MemberProps) {
  const [roleState, roleAction, rolePending] = useActionState(changeMemberRole, undefined);
  const [changed, setChanged] = useState(false);
  const [asking, setAsking] = useState<ConfirmRequest | null>(null);

  const askRemove = () =>
    setAsking(
      confirmFor(
        userId,
        {
          title: `Remove ${name}?`,
          description: `They will lose access to ${workspaceName}. You can invite them again later.${invitesThatStop(sentInvites, "they")}`,
          confirmLabel: "Remove member",
        },
        (form) => removeMemberAction(undefined, form),
      ),
    );

  return (
    <div aria-busy={rolePending || undefined} className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <form action={roleAction} onSubmit={() => setChanged(false)} className="flex items-center gap-2">
          <input type="hidden" name="userId" value={userId} />
          {/* Keyed on the saved role: React resets the form after the action, and an uncontrolled select would fall back
              to the role it was first rendered with. A new key remounts it with the role the server now reports. */}
          <NativeSelect key={role} name="role" defaultValue={role} aria-label={`Role for ${name}`} onChange={() => setChanged(true)} className="h-8">
            <option value="member">Member</option>
            <option value="admin">Admin</option>
          </NativeSelect>
          <Button type="submit" variant="outline" size="sm" pending={rolePending}>
            Save
          </Button>
        </form>
        <Button type="button" variant="destructive" size="sm" aria-label={`Remove ${name}`} onClick={askRemove}>
          Remove
        </Button>
      </div>
      {roleState?.error && (
        <p role="alert" className="text-xs text-destructive">
          {roleState.error}
        </p>
      )}
      {roleState?.ok && !roleState.error && !changed && !rolePending && (
        <p role="status" className="flex items-center gap-1 text-xs text-success">
          <CircleCheck className="size-3.5" aria-hidden />
          {roleState.ok}
        </p>
      )}
      <ConfirmDialog request={asking} onClose={() => setAsking(null)} />
    </div>
  );
}

function InviteButton({ variant, children }: Pick<ComponentProps<typeof Button>, "variant" | "children">) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" variant={variant} size="sm" pending={pending}>
      {children}
    </Button>
  );
}

/** One button that runs an action on one pending invite. */
function InviteAction({ inviteId, action, ...button }: { inviteId: string; action: (form: FormData) => Promise<void> } & ComponentProps<typeof InviteButton>) {
  return (
    <form action={action}>
      <input type="hidden" name="inviteId" value={inviteId} />
      <InviteButton {...button} />
    </form>
  );
}

export function KeepInvite({ inviteId }: { inviteId: string }) {
  return (
    <InviteAction inviteId={inviteId} action={keepInviteAction} variant="outline">
      Keep invite
    </InviteAction>
  );
}

export function RevokeInvite({ inviteId }: { inviteId: string }) {
  return (
    <InviteAction inviteId={inviteId} action={revokeInviteAction} variant="destructive">
      Revoke
    </InviteAction>
  );
}
