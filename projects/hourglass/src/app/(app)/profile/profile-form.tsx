"use client";

import { unstable_rethrow } from "next/navigation";
import { useActionState } from "react";
import { updateProfile, type ActionState } from "@/app/(app)/actions";
import { Button } from "@/components/ui/button";
import { FormError, Input, Label, NativeSelect } from "@/components/ui/input";
import { DATE_FORMATS, type Preferences } from "@/lib/format";

function preferenceSelects(prefs: Preferences) {
  return [
    { name: "week_start", label: "Week starts on", value: prefs.weekStart, options: [["monday", "Monday"], ["sunday", "Sunday"], ["saturday", "Saturday"]] },
    { name: "date_format", label: "Date format", value: prefs.dateFormat, options: DATE_FORMATS.map((f) => [f, f]) },
    { name: "time_format", label: "Time format", value: prefs.timeFormat, options: [["12h", "12-hour (1:30 PM)"], ["24h", "24-hour (13:30)"]] },
    { name: "duration_format", label: "Duration format", value: prefs.durationFormat, options: [["full", "Full (1:30:00)"], ["compact", "Compact (1:30)"], ["decimal", "Decimal (1.50)"]] },
  ];
}

const NO_ANSWER = "Couldn't save your profile: no answer from the server. Check your connection and try again.";

/** `chosen`: what was sent, when it was refused or got no answer, so that the form can go on showing it. */
type ProfileState = (NonNullable<ActionState> & { chosen?: FormData }) | undefined;

async function save(_prev: ProfileState, form: FormData): Promise<ProfileState> {
  const result: ProfileState = await updateProfile(undefined, form).catch((e: unknown) => {
    unstable_rethrow(e); // the redirect of a session that ended
    return { error: NO_ANSWER };
  });
  return result?.error ? { ...result, chosen: form } : result;
}

type Props = { name: string; email: string; timezone: string; zones: string[]; prefs: Preferences };

export function ProfileForm({ name, email, timezone, zones, prefs }: Props) {
  const [state, action, pending] = useActionState(save, undefined);
  const shown = (field: string, saved: string) => {
    const chosen = state?.chosen?.get(field);
    return typeof chosen === "string" ? chosen : saved;
  };
  const zone = shown("timezone", timezone);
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
        <Input id="name" name="name" defaultValue={shown("name", name)} required maxLength={80} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="email">Email</Label>
        <Input id="email" value={email} readOnly disabled />
      </div>
      {/* React resets the form after the action, and a select resets to what it mounted with: the key remounts it on the value to show. */}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="timezone">Time zone</Label>
        <NativeSelect key={zone} id="timezone" name="timezone" defaultValue={zone}>
          {zones.map((z) => (
            <option key={z} value={z}>
              {z.replaceAll("_", " ")}
            </option>
          ))}
        </NativeSelect>
      </div>
      {preferenceSelects(prefs).map((select) => {
        const value = shown(select.name, select.value);
        return (
          <div key={select.name} className="flex flex-col gap-1.5">
            <Label htmlFor={select.name}>{select.label}</Label>
            <NativeSelect key={value} id={select.name} name={select.name} defaultValue={value}>
              {select.options.map(([option, text]) => (
                <option key={option} value={option}>
                  {text}
                </option>
              ))}
            </NativeSelect>
          </div>
        );
      })}
      <div>
        <Button type="submit" size="lg" disabled={pending}>
          Save changes
        </Button>
      </div>
    </form>
  );
}
