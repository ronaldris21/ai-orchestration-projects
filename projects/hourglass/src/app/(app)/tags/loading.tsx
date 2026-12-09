import { ListCardSkeleton, PageSkeleton, ToolbarSkeleton } from "@/components/layout/page-skeleton";

export default function Loading() {
  return (
    <PageSkeleton label="Loading tags">
      <ToolbarSkeleton />
      <ListCardSkeleton />
    </PageSkeleton>
  );
}
