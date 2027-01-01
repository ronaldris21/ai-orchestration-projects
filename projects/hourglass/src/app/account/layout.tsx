import { Logo } from "@/components/brand/logo";

/** Outside the app shell, which needs a workspace: a person without one can delete their account too. */
export default function AccountLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-muted/40 p-4">
      <Logo />
      <div className="flex w-full max-w-lg flex-col gap-4 rounded-xl border bg-background p-6 shadow-sm">{children}</div>
    </main>
  );
}
