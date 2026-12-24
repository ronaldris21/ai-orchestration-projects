"use client";

import { ChevronDown } from "lucide-react";
import { useRef, useState } from "react";
import { changeMemberRole } from "@/app/(app)/actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, type ConfirmRequest } from "@/components/ui/confirm-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { safely, UNREACHABLE } from "@/components/catalog/safe-action";
import { ROLE_BADGE, ROLE_HELP, ROLE_LABEL } from "./roles";
import type { Notify } from "./team-view";

type Props = { userId: string; name: string; role: "admin" | "member"; notify: Notify };

const WHAT_CHANGES = {
  admin: "They will also manage clients, projects, tags and the team.",
  member: "They will only track their own time, and can no longer manage the workspace.",
};

/** Runs the change; resolves to the refusal to show, or null once saved. */
async function saveRole(userId: string, role: "admin" | "member"): Promise<string | null> {
  const form = new FormData();
  form.set("userId", userId);
  form.set("role", role);
  const result = await safely(async () => {
    const r = await changeMemberRole(undefined, form);
    return r?.error ? { ok: false as const, message: r.error } : { ok: true as const };
  });
  return result.ok ? null : (result.message ?? UNREACHABLE);
}

/** The one role control of a member: it shows the role, and choosing another asks before saving. */
export function RoleMenu({ userId, name, role, notify }: Props) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [asking, setAsking] = useState<ConfirmRequest | null>(null);

  function ask(next: "admin" | "member") {
    if (next === role) return;
    const becoming = next === "admin" ? "an admin" : "a member";
    setAsking({
      title: `Make ${name} ${becoming}?`,
      description: WHAT_CHANGES[next],
      confirmLabel: "Change role",
      tone: "default",
      run: async () => {
        const refusal = await saveRole(userId, next);
        if (!refusal) notify({ kind: "info", text: `${name} is now ${becoming}.` });
        return refusal;
      },
    });
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button ref={trigger} variant="ghost" size="sm" aria-label={`Role for ${name}: ${ROLE_LABEL[role]}`} className="-ml-1 gap-1 px-1" />}>
          <Badge variant={ROLE_BADGE[role]} data-testid="role-badge">
            {ROLE_LABEL[role]}
          </Badge>
          <ChevronDown aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-64">
          <DropdownMenuRadioGroup value={role} onValueChange={(next) => ask(next as "admin" | "member")}>
            {(["member", "admin"] as const).map((value) => (
              <DropdownMenuRadioItem key={value} value={value} closeOnClick className="items-start">
                <span className="flex flex-col">
                  <span className="font-medium">{ROLE_LABEL[value]}</span>
                  <span className="text-xs text-muted-foreground">{ROLE_HELP[value]}</span>
                </span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog request={asking} onClose={() => setAsking(null)} returnFocus={trigger} />
    </>
  );
}
