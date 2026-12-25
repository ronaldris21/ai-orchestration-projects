"use client";

import Link from "next/link";
import { useEffect, useTransition } from "react";
import { PageContainer } from "@/components/layout/page";
import { StatusFrame, StatusPage } from "@/components/status-page";
import { Button, buttonVariants } from "@/components/ui/button";
import { HOME_HREF } from "@/config/navigation";
import { WORKSPACE_CHANGED } from "@/lib/shown-workspace";
import { cn } from "@/lib/utils";

type Scope = "app" | "root" | "global";

const TITLE = "Something went wrong · Hourglass";
const MOVED_TITLE = "Reload this page · Hourglass";
const DESCRIPTION: Record<Scope, string> = {
  app: "This page couldn't load. Try again, or pick another page from the menu.",
  root: "This page couldn't load. Try again in a moment.",
  global: "Hourglass couldn't load. Try again in a moment.",
};

/** The digest Next attaches to a server error, or undefined for anything else (a browser error, a thrown string). */
function digestOf(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("digest" in error)) return undefined;
  return typeof error.digest === "string" && error.digest ? error.digest : undefined;
}

/** A page refused because the person is now in another workspace (CLK-373). Trying again can't help: a reload does. */
function MovedPage() {
  return (
    <StatusPage
      tone="error"
      title="This page is out of date"
      description="You are now in another workspace than this page. Reload to go on."
      actions={
        <Button size="lg" className="w-full sm:w-auto" onClick={() => location.reload()}>
          Reload
        </Button>
      }
    />
  );
}

/**
 * Our own copy plus the digest that names this error in the server log. It takes the error only to read the digest:
 * `error.message` is never rendered. "app" keeps the shell around it; "root" and "global" bring their own frame.
 */
export function ErrorBoundaryView({ error, retry, scope }: { error: unknown; retry: () => void; scope: Scope }) {
  const [pending, startTransition] = useTransition();
  const digest = digestOf(error);
  const moved = digest === WORKSPACE_CHANGED;

  useEffect(() => {
    const before = document.title;
    document.title = moved ? MOVED_TITLE : TITLE;
    return () => {
      document.title = before;
    };
  }, [moved]);

  const page = moved ? (
    <MovedPage />
  ) : (
    <StatusPage
      tone="error"
      title="Something went wrong"
      description={DESCRIPTION[scope]}
      actions={
        <>
          <Button size="lg" className="w-full sm:w-auto" pending={pending} onClick={() => startTransition(() => retry())}>
            Try again
          </Button>
          {scope === "app" && (
            <Link href={HOME_HREF} className={cn(buttonVariants({ size: "lg", variant: "outline" }), "w-full sm:w-auto")}>
              Go to Time tracker
            </Link>
          )}
        </>
      }
      reference={
        digest ? (
          <>
            Reference: <code data-testid="error-digest" className="font-mono">{digest}</code>
          </>
        ) : (
          "No reference (browser error)"
        )
      }
    />
  );
  return scope === "app" ? <PageContainer className="pt-12 md:pt-12">{page}</PageContainer> : <StatusFrame>{page}</StatusFrame>;
}
