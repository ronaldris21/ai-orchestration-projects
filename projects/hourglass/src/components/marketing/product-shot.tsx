import { cn } from "@/lib/utils";
import type { Shot } from "./types";

const THEMES = [
  ["light", "dark:hidden"],
  ["dark", "hidden dark:block"],
] as const;

/**
 * The theme is a class on <html>, which a media query can't see, so both themes are in the page. A lazy image that is not
 * displayed is never fetched: a visitor downloads one of the six files.
 */
export function ProductShot({ shot, className }: { shot: Shot; className?: string }) {
  return (
    <figure className={cn("overflow-hidden rounded-lg border bg-card shadow-md dark:shadow-none", className)}>
      {THEMES.map(([theme, visibility]) => {
        const { wide, tablet, phone } = shot[theme];
        return (
          <picture key={theme}>
            <source media="(max-width: 639px)" srcSet={phone.src} width={phone.width} height={phone.height} />
            <source media="(max-width: 1023px)" srcSet={tablet.src} width={tablet.width} height={tablet.height} />
            <img src={wide.src} width={wide.width} height={wide.height} alt={shot.alt} loading="lazy" decoding="async" className={cn("h-auto w-full", visibility)} />
          </picture>
        );
      })}
    </figure>
  );
}
