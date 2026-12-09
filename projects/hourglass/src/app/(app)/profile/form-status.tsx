import { FormError } from "@/components/ui/input";
import type { ActionState } from "@/app/(app)/actions";

export function FormStatus({ state }: { state: ActionState }) {
  return (
    <>
      <FormError message={state?.error} />
      {state?.ok && (
        <p role="status" className="rounded-md bg-primary/10 px-3 py-2 text-sm">
          {state.ok}
        </p>
      )}
    </>
  );
}
