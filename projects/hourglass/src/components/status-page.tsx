import { Compass, TriangleAlert } from "lucide-react";
import { Logo } from "@/components/brand/logo";
import { cn } from "@/lib/utils";

type Tone = "not-found" | "error";

type Props = {
  tone: Tone;
  title: string;
  description: string;
  actions?: React.ReactNode;
  /** Small print under the actions, e.g. the digest that names a server error in the log. */
  reference?: React.ReactNode;
};

/** What a visitor sees when something went wrong: an icon, one h1, one sentence, and the way out. Pages and error boundaries share it. */
export function StatusPage({ tone, title, description, actions, reference }: Props) {
  const Icon = tone === "error" ? TriangleAlert : Compass;
  return (
    <section data-testid="status-page" className="mx-auto flex w-full max-w-md flex-col items-center text-center">
      <div className="flex flex-col items-center gap-3">
        <span className={cn("mb-1 flex size-12 items-center justify-center rounded-full bg-muted", tone === "error" ? "text-destructive" : "text-muted-foreground")}>
          <Icon className="size-6" aria-hidden />
        </span>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        <p className="max-w-[45ch] text-sm leading-6 text-muted-foreground">{description}</p>
      </div>
      {actions && <div className="mt-6 flex w-full flex-col items-stretch gap-2 sm:w-auto sm:flex-row sm:justify-center">{actions}</div>}
      {reference && <p className="mt-4 text-xs text-muted-foreground">{reference}</p>}
    </section>
  );
}

/** The frame where no app shell renders (an unmatched URL, an error outside the app): the logo above the block, centered on the page. */
export function StatusFrame({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-8 bg-background p-4">
      <Logo />
      {children}
    </main>
  );
}
