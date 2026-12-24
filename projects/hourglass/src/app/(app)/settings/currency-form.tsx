"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, type ConfirmRequest } from "@/components/ui/confirm-dialog";
import { FieldError, Label, NativeSelect } from "@/components/ui/input";
import { setCurrencyAction } from "./actions";

type Props = { currency: string; options: { code: string; name: string }[] };

export function CurrencyForm({ currency, options }: Props) {
  const [asking, setAsking] = useState<ConfirmRequest | null>(null);
  const [error, action, pending] = useActionState(async (_prev: string | undefined, form: FormData) => {
    const result = await setCurrencyAction(form);
    if (result.ok) return undefined;
    if (result.code !== "confirm") return result.error;
    form.set("confirmed", "yes");
    setAsking({
      title: `Change the currency to ${String(form.get("currency"))}?`,
      description: result.error,
      confirmLabel: "Change currency",
      tone: "default",
      run: async () => {
        const confirmed = await setCurrencyAction(form);
        return confirmed.ok ? null : confirmed.error;
      },
    });
    return undefined;
  }, undefined);

  return (
    <form action={action} aria-busy={pending || undefined} className="flex flex-col gap-1.5">
      <Label htmlFor="currency">Currency</Label>
      <div className="flex flex-wrap gap-2">
        <NativeSelect id="currency" name="currency" defaultValue={currency} aria-describedby={error && "currency-error"} className="min-w-0 flex-1 basis-56 @[560px]:max-w-72">
          {options.map(({ code, name }) => (
            <option key={code} value={code}>
              {code} · {name}
            </option>
          ))}
        </NativeSelect>
        <Button type="submit" variant="outline" pending={pending}>
          Update currency
        </Button>
      </div>
      <FieldError id="currency-error" message={error} />
      <ConfirmDialog request={asking} onClose={() => setAsking(null)} />
    </form>
  );
}
