import { ListCardSkeleton, PageSkeleton, ToolbarSkeleton } from "@/components/layout/page-skeleton";

export default function Loading() {
  return (
    <PageSkeleton label="Loading projects" frame="container" className="gap-4">
      <ToolbarSkeleton withAdd={false} />
      <ListCardSkeleton />
    </PageSkeleton>
  );
}
