import { PageContainer, PageHeader } from "@/components/layout/page";
import { EmptyState } from "@/components/ui/empty-state";

type Props = { title: string; emptyTitle: string; description: string };

/** Temporary page body for sections that later tickets build out. */
export function PlaceholderPage({ title, emptyTitle, description }: Props) {
  return (
    <PageContainer>
      <PageHeader title={title} />
      <EmptyState bordered title={emptyTitle} description={description} />
    </PageContainer>
  );
}
