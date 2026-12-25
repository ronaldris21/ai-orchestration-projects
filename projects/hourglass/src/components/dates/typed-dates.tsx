import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { FieldError, Input } from "@/components/ui/input";
import { isCivilDate } from "@/lib/reports/summary-url";

export type TypedDatesProps = {
  /** One field for a day, two for a range. */
  labels: [string] | [string, string];
  /** What each field holds when the picker opens, "YYYY-MM-DD". */
  values: string[];
  /** The typed dates, all valid, earliest first. */
  onApply: (dates: string[]) => void;
};

/** Dates typed into the browser's own date fields, so a day years away takes no clicking. */
export function TypedDates({ labels, values, onApply }: TypedDatesProps) {
  const [invalid, setInvalid] = useState(false);
  const errorId = useId();

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    // The picker is a portal: in React's tree a form around the date control would hear this submit too.
    e.stopPropagation();
    const data = new FormData(e.currentTarget);
    const dates = labels.map((_, i) => String(data.get(`date-${i}`) ?? ""));
    if (!dates.every(isCivilDate)) return setInvalid(true);
    onApply(dates.toSorted());
  }

  return (
    <form noValidate onSubmit={submit} className="flex shrink-0 flex-col gap-2 border-b p-2 md:border-b-0">
      {labels.map((label, i) => (
        <label key={label} className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
          {label}
          <Input
            type="date"
            name={`date-${i}`}
            defaultValue={values[i]}
            onChange={() => setInvalid(false)}
            aria-invalid={invalid || undefined}
            aria-describedby={invalid ? errorId : undefined}
            className="px-2 font-normal text-foreground"
          />
        </label>
      ))}
      <FieldError id={errorId} message={invalid ? "Pick a valid date." : null} />
      <Button type="submit" variant="outline" size="sm">
        Go
      </Button>
    </form>
  );
}
