"use client";

import { Button } from "@/components/ui/button";

/** Our own copy plus the digest that names this error in the server log. Never renders `error.message`. */
export function ErrorBoundaryView({ digest, reset }: { digest: string | undefined; reset: () => void }) {
  return (
    <main className="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center gap-3 p-6 text-center">
      <h1 className="text-xl font-semibold">Something went wrong</h1>
      <p className="text-sm text-muted-foreground">
        {digest ? (
          <>
            Reference: <code data-testid="error-digest">{digest}</code>
          </>
        ) : (
          "No reference (browser error)"
        )}
      </p>
      <Button onClick={reset}>Try again</Button>
    </main>
  );
}
