"use client";

import Link from "next/link";
import { useActionState } from "react";
import { updateProfile, type ActionState } from "@/app/(app)/actions";
import { Button } from "@/components/ui/button";
import { FormError, Input, Label, NativeSelect } from "@/components/ui/input";
import { actionFailure, failureText, loginHref, type ActionFailure } from "@/lib/action-failure";
import { DATE_FORMATS, type Preferences } from "@/lib/format";

function preferenceSelects(prefs: Preferences) {
  return [
    { name: "week_start", label: "Week starts on", value: prefs.weekStart, options: [["monday", "Monday"], ["sunday", "Sunday"], ["saturday", "Saturday"]] },
    { name: "date_format", label: "Date format", value: prefs.dateFormat, options: DATE_FORMATS.map((f) => [f, f]) },
    { name: "time_format", label: "Time format", value: prefs.timeFormat, options: [["12h", "12-hour (1:30 PM)"], ["24h", "24-hour (13:30)"]] },
    { name: "duration_format", label: "Duration format", value: prefs.durationFormat, options: [["full", "Full (1:30:00)"], ["compact", "Compact (1:30)"], ["decimal", "Decimal (1.50)"]] },
  ];
}

/** `chosen`: what was sent, when the save did not succeed, so that the form can go on showing it. `refusals` keys the alert. */
type ProfileState = (NonNullable<ActionState> & { chosen?: FormData; failure?: ActionFailure; refusals?: number }) | undefined;

async function save(prev: ProfileState, form: FormData): Promise<ProfileState> {
  const result: ProfileState = await updateProfile(undefined, form).catch(async (e: unknown) => {
    const failure = await actionFailure(e);
    return { failure, error: failureText(failure, { tried: "save your profile", done: "your profile was saved" }) };
  });
  return result?.error ? { ...result, chosen: form, refusals: (prev?.refusals ?? 0) + 1 } : result;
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
      {/* A new node for each refusal, so that the same message is announced again. */}
      <FormError key={state?.refusals} message={state?.error} />
      {state?.failure === "signed-out" && (
        <p className="text-sm">
          <Link href={loginHref("/profile")} target="_blank" className="font-medium text-primary underline underline-offset-4">
            Log in in a new tab
          </Link>
        </p>
      )}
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
