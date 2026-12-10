import { ListCardSkeleton, PageSkeleton, ToolbarSkeleton } from "@/components/layout/page-skeleton";

export default function Loading() {
  return (
    <PageSkeleton label="Loading tags" frame="container">
      <ToolbarSkeleton />
      <ListCardSkeleton />
    </PageSkeleton>
  );
}
