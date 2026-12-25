"use client";

import { ChevronDown } from "lucide-react";
import { useRef } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ROLE_LABEL, type MemberRow, type Role } from "./types";

const CHOICES: { role: Role; does: string }[] = [
  { role: "admin", does: "Manages projects and the team" },
  { role: "member", does: "Tracks time" },
];

/** The one place a person's role shows. A menu where the viewer may change it, plain text where they may not. */
export function RoleControl({ member, onPick }: { member: MemberRow; onPick: (role: Role, focus: HTMLElement | null) => void }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const label = ROLE_LABEL[member.role];
  if (!member.canChangeRole) {
    return (
      <div className="flex min-w-0 flex-col items-start gap-0.5">
        <Badge variant={member.role === "owner" ? "primary" : "neutral"} data-testid="role-badge">
          {label}
        </Badge>
        {member.why && <span className="text-xs text-muted-foreground">{member.why}</span>}
      </div>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button ref={trigger} variant="outline" size="sm" aria-label={`Role for ${member.name}: ${label}`} className="w-24 justify-between" />}>
        <span data-testid="role-badge">{label}</span>
        <ChevronDown aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-60">
        <DropdownMenuRadioGroup value={member.role} onValueChange={(role) => role !== member.role && onPick(role as Role, trigger.current)}>
          {CHOICES.map(({ role, does }) => (
            <DropdownMenuRadioItem key={role} value={role} closeOnClick>
              <span className="flex flex-col">
                <span className="font-medium">{ROLE_LABEL[role]}</span>
                <span className="text-xs text-muted-foreground">{does}</span>
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
