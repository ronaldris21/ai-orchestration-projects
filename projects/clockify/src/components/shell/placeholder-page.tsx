/** Temporary page body for sections that later tickets build out. */
export function PlaceholderPage({ title, description }: { title: string; description: string }) {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-4 sm:p-6">
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      <div className="rounded-lg border border-dashed bg-background p-10 text-center text-sm text-muted-foreground">
        {description}
      </div>
    </div>
  );
}
