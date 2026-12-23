"use client";

import { useLayoutEffect } from "react";
import { ErrorBoundaryView } from "@/components/error-boundary-view";
import { THEME_MEDIA_QUERY } from "@/lib/theme";
import "./globals.css";

/**
 * Replaces the root layout, so the theme script is not there and a client component has no request nonce to give one.
 * It follows the OS instead: `color-scheme` is set on the first paint and the dark tokens switch on before the browser paints.
 */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  useLayoutEffect(() => {
    document.documentElement.classList.toggle("dark", matchMedia(THEME_MEDIA_QUERY).matches);
  }, []);
  return (
    <html lang="en" className="h-full antialiased" style={{ colorScheme: "light dark" }}>
      <body className="h-full">
        <ErrorBoundaryView error={error} retry={retry} scope="global" />
      </body>
    </html>
  );
}
