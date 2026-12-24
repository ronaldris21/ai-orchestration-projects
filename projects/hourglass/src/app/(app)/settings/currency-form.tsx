"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, type ConfirmRequest } from "@/components/ui/confirm-dialog";
import { FieldError, Label, NativeSelect } from "@/components/ui/input";
import type { CurrencyResult } from "@/server/rates";
import { setCurrencyAction } from "./actions";

type Props = { workspaceId: string; currency: string; options: { code: string; label: string }[] };
/** `draft`: a pick not saved yet. `saved`: the currency just changed to. */
type State = { draft?: string; saved?: string; error?: string };

export function CurrencyForm({ workspaceId, currency, options }: Props) {
  const [{ draft, saved, error }, show] = useState<State>({});
  const [asking, setAsking] = useState<ConfirmRequest | null>(null);
  const [pending, startTransition] = useTransition();
  const selected = draft ?? currency;

  async function change(to: string, confirmed: boolean): Promise<CurrencyResult> {
    const answer = await setCurrencyAction({ workspaceId, from: currency, to, confirmed });
    if (answer.ok) show({ saved: to === currency ? undefined : to });
    return answer;
  }

  function ask(to: string, description: string) {
    setAsking({
      title: `Change the currency to ${to}?`,
      description,
      confirmLabel: `Change to ${to}`,
      tone: "default",
      run: async () => {
        const answer = await change(to, true);
        return answer.ok ? null : answer.error;
      },
    });
  }

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    startTransition(async () => {
      const answer = await change(selected, false);
      if (answer.ok) return;
      if (answer.code === "confirm") ask(selected, answer.error);
      else show({ draft: selected, error: answer.error });
    });
  }

  return (
    <div className="@container rounded-lg border bg-card p-5 shadow-xs">
      <form onSubmit={submit} aria-busy={pending || undefined} className="flex flex-col gap-1.5">
        <Label htmlFor="currency">Currency</Label>
        <div className="flex flex-wrap items-center gap-2">
          <NativeSelect id="currency" value={selected} onChange={(e) => show({ draft: e.target.value })} aria-invalid={error ? true : undefined} aria-describedby={error ? "currency-error currency-help" : "currency-help"} className="min-w-0 flex-1 basis-56 @[560px]:max-w-72">
            {options.map(({ code, label }) => (
              <option key={code} value={code}>
                {label}
              </option>
            ))}
          </NativeSelect>
          <Button type="submit" variant="outline" pending={pending}>
            Update currency
          </Button>
          <p role="status" className="text-sm text-success">{saved && `Currency updated to ${saved}.`}</p>
        </div>
        <FieldError id="currency-error" message={error} />
        <p id="currency-help" className="text-xs text-muted-foreground">
          Rates are kept in the currency they were typed in. Nothing is converted.
        </p>
      </form>
      {/* Also called after a confirmed change, so it keeps what that change just showed. */}
      <ConfirmDialog request={asking} onClose={() => { setAsking(null); show((now) => ({ ...now, draft: undefined })); }} />
    </div>
  );
}
