"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Label, NativeSelect } from "@/components/ui/input";
import { timesheetHref } from "@/lib/timesheet/sheet";

type Teammate = { userId: string; name: string; email: string };
type Props = { teammates: Teammate[]; selected?: string; week: string };

/** Whose week the timesheet shows, "Me" first. The URL is the state, as with the week. */
export function TeammatePicker({ teammates, selected = "", week }: Props) {
  const router = useRouter();
  const [field, setField] = useState({ selected, value: selected });
  // The field follows the week shown but stays mounted, so arrowing through it doesn't lose the focus.
  if (field.selected !== selected) setField({ selected, value: selected });
  // Two people with one name are told apart by email.
  const option = ({ name, email }: Teammate) => (teammates.filter((t) => t.name === name).length > 1 ? `${name} (${email})` : name);
  return (
    <div className="flex items-center gap-2">
      <Label htmlFor="teammate">Teammate</Label>
      <NativeSelect
        id="teammate"
        value={field.value}
        className="w-28 sm:w-56"
        onChange={(e) => {
          setField({ selected, value: e.target.value });
          router.push(timesheetHref(week, e.target.value));
        }}
      >
        <option value="">Me</option>
        {teammates.map((t) => (
          <option key={t.userId} value={t.userId}>
            {option(t)}
          </option>
        ))}
      </NativeSelect>
    </div>
  );
}
