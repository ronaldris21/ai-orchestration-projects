import { ListCardSkeleton, PageSkeleton } from "@/components/layout/page-skeleton";

export default function Loading() {
  return (
    <PageSkeleton label="Loading the team" frame="container" className="gap-4">
      <ListCardSkeleton rows={6} />
    </PageSkeleton>
  );
}
