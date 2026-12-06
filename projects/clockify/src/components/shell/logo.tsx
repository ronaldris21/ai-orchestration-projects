import { Hourglass } from "lucide-react";

export function Logo() {
  return (
    <span className="flex items-center gap-2 text-lg font-semibold tracking-tight text-foreground">
      <span className="flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
        <Hourglass className="size-4" aria-hidden />
      </span>
      Hourglass
    </span>
  );
}
