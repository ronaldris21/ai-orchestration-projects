import { ListCardSkeleton, PageSkeleton, ToolbarSkeleton } from "@/components/layout/page-skeleton";

export default function Loading() {
  return (
    <PageSkeleton label="Loading projects" frame="container">
      <ToolbarSkeleton withAdd={false} />
      <ListCardSkeleton />
    </PageSkeleton>
  );
}
