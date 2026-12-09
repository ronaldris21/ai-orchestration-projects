import { PageSkeleton } from "@/components/layout/page-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <PageSkeleton label="Loading" frame="container">
      <Skeleton className="h-52 rounded-lg" />
    </PageSkeleton>
  );
}
