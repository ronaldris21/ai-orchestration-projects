"use client";

import { useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, type ConfirmRequest } from "@/components/ui/confirm-dialog";
import { FieldError, Input, Label, NativeSelect } from "@/components/ui/input";
import type { RateResult } from "@/server/rates";
import { removeDefaultRateAction, setDefaultRateAction } from "./actions";

/** `date` is null for a rate that starts at the beginning. `label` names the value and its period. */
type RateRow = { id: number; value: string; date: string | null; label: string };
type Fields = { rateId?: number; rate: string; starts: "date" | "beginning"; date: string };
type Props = { currency: string; today: string; hasRates: boolean; rates: RateRow[] };

/** The latest rate is filled in, so pressing the button by accident can't stop it: an empty rate means "no rate". */
const newRate = ({ today, hasRates, rates }: Props): Fields => ({ rate: rates[0]?.value ?? "", starts: hasRates ? "date" : "beginning", date: today });

export function DefaultRate(props: Props) {
  const { currency, today, rates } = props;
  const [draft, setDraft] = useState<Fields | null>(null);
  const [answer, setAnswer] = useState<RateResult>();
  const [asking, setAsking] = useState<ConfirmRequest | null>(null);
  const [pending, startTransition] = useTransition();
  const rateRef = useRef<HTMLInputElement>(null);
  const fields = draft ?? newRate(props);

  function show(next: Fields | null, result?: RateResult) {
    setDraft(next);
    setAnswer(result);
  }

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    startTransition(async () => {
      const result = await setDefaultRateAction(form);
      show(result.ok ? null : fields, result);
    });
  }

  function edit({ id, value, date }: RateRow) {
    show({ rateId: id, rate: value, starts: date ? "date" : "beginning", date: date ?? today });
    rateRef.current?.focus();
  }

  const askRemove = ({ id, label }: RateRow) =>
    setAsking({
      title: "Remove this rate?",
      description: `${label}. That time then uses the rate before it, if there is one.`,
      confirmLabel: "Remove rate",
      run: async () => {
        const form = new FormData();
        form.set("rateId", String(id));
        const result = await removeDefaultRateAction(form);
        if (!result.ok) return result.error;
        show(null, result);
        return null;
      },
    });

  return (
    <div className="flex flex-col gap-4 border-t pt-5">
      <form onSubmit={submit} aria-busy={pending || undefined} className="flex flex-col gap-3">
        <input type="hidden" name="currency" value={currency} />
        {fields.rateId && <input type="hidden" name="rateId" value={fields.rateId} />}
        <RateFields fields={fields} currency={currency} today={today} rateRef={rateRef} answer={answer} onChange={(patch) => setDraft({ ...fields, ...patch })} />
        <div className="flex items-center gap-2">
          <Button type="submit" pending={pending}>
            Update rate
          </Button>
          {fields.rateId && (
            <Button type="button" variant="ghost" onClick={() => show(null)}>
              Cancel
            </Button>
          )}
          <p role="status" className="text-sm text-success">
            {answer?.ok && !draft && "Rates updated."}
          </p>
        </div>
      </form>
      <RateList rates={rates} onChange={edit} onRemove={askRemove} />
      <ConfirmDialog request={asking} onClose={() => setAsking(null)} />
    </div>
  );
}

type RateFieldsProps = {
  fields: Fields;
  currency: string;
  today: string;
  rateRef: React.RefObject<HTMLInputElement | null>;
  answer: RateResult | undefined;
  onChange: (patch: Partial<Fields>) => void;
};

function RateFields({ fields, currency, today, rateRef, answer, onChange }: RateFieldsProps) {
  const refusal = answer?.ok === false ? answer : null;
  const describedBy = refusal ? "rate-error rate-help" : "rate-help";
  const invalid = (field: "rate" | "from") => refusal?.field === field || undefined;
  return (
    <>
      <div className="grid gap-4 @[560px]:grid-cols-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="default-rate">Default hourly rate ({currency})</Label>
          <Input ref={rateRef} id="default-rate" name="rate" inputMode="decimal" autoComplete="off" maxLength={64} placeholder="No rate" value={fields.rate} onChange={(e) => onChange({ rate: e.target.value })} aria-invalid={invalid("rate")} aria-describedby={describedBy} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="rate-starts">Starts</Label>
          <NativeSelect id="rate-starts" name="starts" value={fields.starts} onChange={(e) => onChange({ starts: e.target.value === "date" ? "date" : "beginning" })}>
            <option value="date">On a date</option>
            <option value="beginning">From the beginning</option>
          </NativeSelect>
        </div>
        {fields.starts === "date" && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="rate-date">Start date</Label>
            <Input id="rate-date" name="date" type="date" required min="2000-01-01" max={today} value={fields.date} onChange={(e) => onChange({ date: e.target.value })} aria-invalid={invalid("from")} aria-describedby={describedBy} />
          </div>
        )}
      </div>
      <FieldError id="rate-error" message={refusal?.error} />
      <p id="rate-help" className="text-xs text-muted-foreground">
        Applies until the next rate starts. An earlier date also changes reports you have already sent for that period.
      </p>
    </>
  );
}

type RateListProps = { rates: RateRow[]; onChange: (rate: RateRow) => void; onRemove: (rate: RateRow) => void };

function RateList({ rates, onChange, onRemove }: RateListProps) {
  if (rates.length === 0) return <p className="text-sm text-muted-foreground">No rates yet.</p>;
  return (
    <ul aria-label="Rates" className="divide-y rounded-md border">
      {rates.map((rate) => (
        <li key={rate.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2 text-sm">
          <span className="tabular-nums">{rate.label}</span>
          <span className="flex gap-1">
            <Button variant="outline" size="sm" aria-label={`Change ${rate.label}`} onClick={() => onChange(rate)}>
              Change
            </Button>
            <Button variant="destructive" size="sm" aria-label={`Remove ${rate.label}`} onClick={() => onRemove(rate)}>
              Remove
            </Button>
          </span>
        </li>
      ))}
    </ul>
  );
}
