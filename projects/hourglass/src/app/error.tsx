"use client";

import { ErrorBoundaryView } from "@/components/error-boundary-view";

export default function RootError({ error, retry }: { error: unknown; retry: () => void }) {
  return <ErrorBoundaryView error={error} retry={retry} scope="root" />;
}
