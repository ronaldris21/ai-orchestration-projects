"use client";

import { useActionState } from "react";
import { updateProfile } from "@/app/(app)/actions";
import { Button } from "@/components/ui/button";
import { FormError, Input, Label, NativeSelect } from "@/components/ui/input";
import { DATE_FORMATS, type Preferences } from "@/lib/format";

/** The four preference selects. Their names are the `user` column names, which the action reads. */
function preferenceSelects(prefs: Preferences) {
  return [
    { name: "week_start", label: "Week starts on", value: prefs.weekStart, options: [["monday", "Monday"], ["sunday", "Sunday"], ["saturday", "Saturday"]] },
    { name: "date_format", label: "Date format", value: prefs.dateFormat, options: DATE_FORMATS.map((f) => [f, f]) },
    { name: "time_format", label: "Time format", value: prefs.timeFormat, options: [["12h", "12-hour (1:30 PM)"], ["24h", "24-hour (13:30)"]] },
    { name: "duration_format", label: "Duration format", value: prefs.durationFormat, options: [["full", "Full (1:30:00)"], ["compact", "Compact (1:30)"], ["decimal", "Decimal (1.50)"]] },
  ];
}

type Props = { name: string; email: string; timezone: string; zones: string[]; prefs: Preferences };

export function ProfileForm({ name, email, timezone, zones, prefs }: Props) {
  const [state, action, pending] = useActionState(updateProfile, undefined);
  return (
    <form action={action} className="flex flex-col gap-4 rounded-lg border bg-background p-6">
      <FormError message={state?.error} />
      {state?.ok && (
        <p role="status" className="rounded-md bg-primary/10 px-3 py-2 text-sm">
          {state.ok}
        </p>
      )}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="name">Name</Label>
        <Input id="name" name="name" defaultValue={name} required maxLength={80} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="email">Email</Label>
        <Input id="email" value={email} readOnly disabled />
      </div>
      {/* React resets the form after the action, and a select resets to what it mounted with: the key remounts it on the saved value. */}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="timezone">Time zone</Label>
        <NativeSelect key={timezone} id="timezone" name="timezone" defaultValue={timezone}>
          {zones.map((z) => (
            <option key={z} value={z}>
              {z.replaceAll("_", " ")}
            </option>
          ))}
        </NativeSelect>
      </div>
      {preferenceSelects(prefs).map((select) => (
        <div key={select.name} className="flex flex-col gap-1.5">
          <Label htmlFor={select.name}>{select.label}</Label>
          <NativeSelect key={select.value} id={select.name} name={select.name} defaultValue={select.value}>
            {select.options.map(([value, text]) => (
              <option key={value} value={value}>
                {text}
              </option>
            ))}
          </NativeSelect>
        </div>
      ))}
      <div>
        <Button type="submit" size="lg" disabled={pending}>
          Save changes
        </Button>
      </div>
    </form>
  );
}
