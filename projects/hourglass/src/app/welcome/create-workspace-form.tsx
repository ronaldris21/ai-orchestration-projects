"use client";

import Link from "next/link";
import { useActionState } from "react";
import { logOut } from "@/app/(auth)/actions";
import { createWorkspaceAction } from "@/app/(app)/actions";
import { Button, buttonVariants } from "@/components/ui/button";
import { FormError, Input, Label } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export function CreateWorkspaceForm() {
  const [state, action, pending] = useActionState(createWorkspaceAction, undefined);
  return (
    <div className="flex flex-col gap-4">
      <form action={action} className="flex flex-col gap-4">
        <h1 className="text-xl font-semibold">Create a workspace</h1>
        <p className="text-sm text-muted-foreground">You’re not a member of any workspace yet. Create one, or open an invite link from your team.</p>
        <FormError message={state?.error} />
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="name">Workspace name</Label>
          <Input id="name" name="name" required maxLength={80} />
        </div>
        <Button type="submit" size="lg" disabled={pending}>
          Create workspace
        </Button>
      </form>
      <form action={logOut}>
        <Button type="submit" variant="ghost" className="w-full">
          Log out
        </Button>
      </form>
      <Link href="/account/delete" className={cn(buttonVariants({ variant: "destructive" }))}>
        Delete my account
      </Link>
    </div>
  );
}
