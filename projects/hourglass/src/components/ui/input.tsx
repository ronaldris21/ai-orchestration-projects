import { CircleAlert } from "lucide-react";
import { cn } from "@/lib/utils";

function Input({ className, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      data-slot="input"
      className={cn(
        "h-9 w-full min-w-0 rounded-md border border-input bg-card px-3 text-sm outline-none transition-colors duration-(--duration-fast) placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive",
        className,
      )}
      {...props}
    />
  );
}

// The arrow and the spacing around it are ours because each browser version draws its own a little differently.
// Forced colors gets the browser's arrow back: a background picture keeps its color there and could vanish.
function NativeSelect({ className, ...props }: React.ComponentProps<"select">) {
  return (
    <select
      data-slot="select"
      className={cn(
        "h-9 appearance-none rounded-md border border-input bg-card bg-(image:--select-chevron) bg-position-[right_3px_center] bg-no-repeat pt-px pr-6 pl-3 text-sm outline-none forced-colors:appearance-auto forced-colors:bg-none forced-colors:px-2 forced-colors:pt-0 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive",
        className,
      )}
      {...props}
    />
  );
}

function Label({ className, ...props }: React.ComponentProps<"label">) {
  return <label data-slot="label" className={cn("text-sm font-medium", className)} {...props} />;
}

function FormError({ message, testId = "form-error", id }: { message?: string | null; testId?: string; id?: string }) {
  if (!message) return null;
  return (
    <p id={id} role="alert" data-testid={testId} className="flex items-start gap-2 rounded-md border border-destructive/30 bg-card px-3 py-2 text-sm text-destructive">
      <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
      {message}
    </p>
  );
}

/** A one-line message under the field it is about. Point the field's aria-describedby at `id`. */
function FieldError({ id, message, className }: { id?: string; message?: string | null; className?: string }) {
  if (!message) return null;
  return (
    <p id={id} role="alert" className={cn("text-xs text-destructive", className)}>
      {message}
    </p>
  );
}

export { FieldError, FormError, Input, Label, NativeSelect };
