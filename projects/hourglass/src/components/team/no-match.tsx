import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";

/** A search that found nothing, with the way back to the whole list. */
export function NoMatch({ noun, query, onClear }: { noun: string; query: string; onClear: () => void }) {
  return (
    <EmptyState
      title={`No ${noun} match "${query.trim()}"`}
      description="Try part of a name or an email address."
      action={
        <Button variant="outline" onClick={onClear}>
          Clear search
        </Button>
      }
    />
  );
}
