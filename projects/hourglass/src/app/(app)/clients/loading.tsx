import { ListCardSkeleton, PageSkeleton, ToolbarSkeleton } from "@/components/layout/page-skeleton";

export default function Loading() {
  return (
    <PageSkeleton label="Loading clients" frame="container">
      <ToolbarSkeleton />
      <ListCardSkeleton />
    </PageSkeleton>
  );
}
