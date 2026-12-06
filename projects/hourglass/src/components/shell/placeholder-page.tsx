import { EmptyState } from "@/components/ui/empty-state";
import { PageContainer, PageHeader } from "./page";

/** Temporary page body for sections that later tickets build out. */
export function PlaceholderPage({ title, description }: { title: string; description: string }) {
  return (
    <PageContainer>
      <PageHeader title={title} />
      <div className="rounded-lg border bg-card shadow-xs">
        <EmptyState description={description} />
      </div>
    </PageContainer>
  );
}
