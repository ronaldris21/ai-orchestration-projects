import { Clock, ListPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { TrackerMode } from "./use-tracker-mode";

const MODES = [
  { mode: "timer", label: "Timer mode", Icon: Clock },
  { mode: "manual", label: "Manual mode", Icon: ListPlus },
] as const;

export function ModeSwitch({ mode, onChange }: { mode: TrackerMode; onChange: (mode: TrackerMode) => void }) {
  return (
    <div role="group" aria-label="Tracking mode" className="flex shrink-0 gap-0.5 rounded-md bg-muted p-0.5">
      {MODES.map(({ mode: m, label, Icon }) => (
        <Button
          key={m}
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          aria-pressed={mode === m}
          title={label}
          onClick={() => onChange(m)}
          className={cn("text-muted-foreground hover:bg-card", mode === m && "bg-card text-foreground shadow-xs")}
        >
          <Icon />
        </Button>
      ))}
    </div>
  );
}
