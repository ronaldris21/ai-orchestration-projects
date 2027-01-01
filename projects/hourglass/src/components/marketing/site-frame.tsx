import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { SiteLink } from "./types";

const TEXT_LINK =
  "inline-flex h-9 items-center rounded-md px-3 text-sm font-medium text-muted-foreground transition-colors duration-(--duration-fast) hover:text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring";

type FrameProps = { brand: React.ReactNode; sections: SiteLink[]; logIn: SiteLink; signUp: SiteLink; legal: SiteLink[]; tagline: string; children: React.ReactNode };

/** Header, main and footer of a public page. The brand, links and words come from the caller. */
export function SiteFrame({ brand, sections, logIn, signUp, legal, tagline, children }: FrameProps) {
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="border-b bg-card">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between gap-2 px-4 md:px-6">
          {/* The proxy sends `/` on to the app for anyone with a session cookie, so the page reads none. */}
          <Link href="/" className="rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card">
            {brand}
          </Link>
          <div className="flex items-center gap-1">
            <nav aria-label="Page sections" className="hidden sm:block">
              <SectionLinks links={sections} />
            </nav>
            <Link href={logIn.href} className={TEXT_LINK}>
              {logIn.label}
            </Link>
            <Link href={signUp.href} className={cn(buttonVariants())}>
              {signUp.label}
            </Link>
          </div>
        </div>
      </header>
      <main className="flex-1">{children}</main>
      <footer className="border-t">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-8 md:px-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-col gap-2">
            {brand}
            <p className="text-sm text-muted-foreground">{tagline}</p>
          </div>
          <nav aria-label="Footer" className="-ml-3 sm:ml-0">
            <SectionLinks links={[...sections, logIn, signUp, ...legal]} />
          </nav>
        </div>
      </footer>
    </div>
  );
}

function SectionLinks({ links }: { links: SiteLink[] }) {
  return (
    <ul className="flex flex-wrap items-center">
      {links.map(({ label, href }) => (
        <li key={href}>
          {/* A link to a section is a plain one: it works from this page and from any other. */}
          {href.includes("#") ? (
            <a href={href} className={TEXT_LINK}>
              {label}
            </a>
          ) : (
            <Link href={href} className={TEXT_LINK}>
              {label}
            </Link>
          )}
        </li>
      ))}
    </ul>
  );
}
