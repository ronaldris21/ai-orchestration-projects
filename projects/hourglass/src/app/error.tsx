"use client";

import { ErrorBoundaryView } from "@/components/error-boundary-view";

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorBoundaryView digest={error.digest} reset={reset} />;
}
