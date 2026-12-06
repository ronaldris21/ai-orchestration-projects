"use client";

import { ErrorBoundaryView } from "@/components/error-boundary-view";
import "./globals.css";

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="h-full">
        <ErrorBoundaryView digest={error.digest} reset={reset} />
      </body>
    </html>
  );
}
