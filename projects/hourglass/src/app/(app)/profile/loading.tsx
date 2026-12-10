import { PageSkeleton } from "@/components/layout/page-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <PageSkeleton label="Loading your profile" className="max-w-3xl">
      <div className="flex flex-col gap-4 rounded-lg border bg-background p-6">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex flex-col gap-1.5">
            <Skeleton className="h-4 w-20" />
            <Skeleton className="h-9" />
          </div>
        ))}
        <Skeleton className="h-9 w-24" />
      </div>
    </PageSkeleton>
  );
}
