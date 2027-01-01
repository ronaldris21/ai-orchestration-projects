"use client";

import { useRef, useState, useTransition } from "react";
import { type RateAnswer, removeRateAction, setRateAction } from "@/app/(app)/settings/actions";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, type ConfirmRequest } from "@/components/ui/confirm-dialog";
import { FieldError, FormError, Input, Label, NativeSelect } from "@/components/ui/input";
import { attempt } from "@/lib/action-failure";
import type { RateRow, RateView } from "@/server/rate-view";
import type { RateScope } from "@/server/rates";

type Fields = { changing?: RateRow; rate: string; starts: "date" | "beginning"; date: string };
/** `onChanged` gets the rates as they are after a save or a removal. */
type Props = { scope: RateScope; view: RateView; onChanged?: (view: RateView) => void };
/** The server's answer, or why it gave none. */
type Answer = RateAnswer | { ok: false; error: string; field?: undefined };

const LIST = new Intl.ListFormat("en");
const SAVE = { tried: "save the rate", done: "the rate was saved" };
const REMOVE = { tried: "remove the rate", done: "the rate was removed" };
const unanswered = (error: string): Answer => ({ ok: false, error });

const PAST = "A past date changes amounts for time already tracked, so they may differ from reports you have sent.";

/** What differs with who the rates are for. `next`: what time uses once the last rate is removed, after "will then". */
type Words = { label: string; next: string; empty: (view: RateView) => React.ReactNode };
const WORDS: Record<"workspace" | "project" | "person", Words> = {
  workspace: {
    label: "Default hourly rate",
    next: "have no rate",
    empty: ({ currency, kept }) => <>{kept.length > 0 ? `No rates in ${currency} yet.` : "No rates yet."} Add one to put an amount on billable time.</>,
  },
  project: {
    label: "Hourly rate",
    next: "use the person's rate, or the workspace rate",
    empty: () => "No rate of its own. Time uses the person's rate, or the workspace rate.",
  },
  person: {
    label: "Hourly rate",
    next: "use the workspace rate",
    empty: () => "No rate of their own. Time uses the workspace rate.",
  },
};

function wordsFor(scope: RateScope): Words {
  if (!scope) return WORDS.workspace;
  return "projectId" in scope ? WORDS.project : WORDS.person;
}

/** The latest rate is filled in, so pressing the button by accident can't stop it: an empty rate means "no rate". */
const newRate = ({ today, hasRates, rates }: RateView): Fields => ({ rate: rates[0]?.value ?? "", starts: hasRates ? "date" : "beginning", date: today });

/** Read from what was sent: a press before the scripts load holds what was typed, which the state never saw. */
const sentFields = (shown: Fields, form: FormData): Fields => ({
  changing: shown.changing,
  rate: String(form.get("rate")),
  starts: form.get("starts") === "date" ? "date" : "beginning",
  date: String(form.get("date") ?? shown.date),
});

/** The form and the list of one scope's rates, for Settings and for the dialog of a project or a person. */
export function RateEditor({ scope, view, onChanged }: Props) {
  const { currency, today, rates } = view;
  const words = wordsFor(scope);
  const [{ draft, answer }, show] = useState<{ draft?: Fields; answer?: Answer }>({});
  const [asking, setAsking] = useState<ConfirmRequest | null>(null);
  const [pending, startTransition] = useTransition();
  const rateRef = useRef<HTMLInputElement>(null);
  const fields = draft ?? newRate(view);

  function save(form: FormData) {
    startTransition(async () => {
      const answer = await attempt<Answer>(() => setRateAction(scope, form), SAVE, unanswered);
      show({ draft: answer.ok ? undefined : sentFields(fields, form), answer });
      if (answer.ok) onChanged?.(answer.view);
    });
  }

  function edit(changing: RateRow) {
    show({ draft: { changing, rate: changing.value, starts: changing.date ? "date" : "beginning", date: changing.date ?? today } });
    rateRef.current?.focus();
  }

  const askRemove = ({ id, label }: RateRow) => {
    const older = rates[rates.findIndex((rate) => rate.id === id) + 1];
    setAsking({
      title: "Remove this rate?",
      description: `${label}. Time in this period will then ${older?.amount ? `use ${older.amount}` : words.next}. Your other rates stay the same. ${PAST}`,
      confirmLabel: "Remove rate",
      run: async () => {
        const answer = await attempt<Answer>(() => removeRateAction(scope, id), REMOVE, unanswered);
        if (!answer.ok) return answer.error;
        show({ answer });
        onChanged?.(answer.view);
        return null;
      },
    });
  };

  return (
    <div className="@container flex flex-col gap-4">
      {/* A client function, so that React keeps an early press and sends it once loaded. Not reset: the typed values stay. */}
      <form action={save} onReset={(e) => e.preventDefault()} aria-busy={pending || undefined} className="flex flex-col gap-3">
        <input type="hidden" name="currency" value={currency} />
        {fields.changing && <input type="hidden" name="rateId" value={fields.changing.id} />}
        {fields.changing && <p className="text-sm">You&apos;re changing the rate {fields.changing.label}. Your other rates keep their amounts and start dates.</p>}
        <RateFields label={words.label} fields={fields} currency={currency} today={today} rateRef={rateRef} answer={answer} onChange={(patch) => show({ draft: { ...fields, ...patch } })} />
        <div className="flex items-center gap-2">
          <Button type="submit" pending={pending}>{fields.changing ? "Save change" : "Save rate"}</Button>
          {fields.changing && <Button type="button" variant="ghost" onClick={() => show({})}>Cancel</Button>}
          <p role="status" className="text-sm text-success">{answer?.ok && "Rates updated."}</p>
        </div>
      </form>
      {!scope && <KeptRates {...view} />}
      <h3 id="rate-history" className="-mb-2 text-sm font-medium">Rate history</h3>
      <RateList rates={rates} none={words.empty(view)} onChange={edit} onRemove={askRemove} />
      <ConfirmDialog request={asking} onClose={() => setAsking(null)} />
    </div>
  );
}

type RateFieldsProps = Pick<RateView, "currency" | "today"> & { label: string; fields: Fields; rateRef: React.RefObject<HTMLInputElement | null>; answer?: Answer; onChange: (patch: Partial<Fields>) => void };

function RateFields({ label, fields, currency, today, rateRef, answer, onChange }: RateFieldsProps) {
  const refusal = answer?.ok === false ? answer : null;
  const errorAt = (field?: "rate" | "from") => (refusal?.field === field ? refusal?.error : undefined);
  const aria = (field: "rate" | "from") => (errorAt(field) ? { "aria-invalid": true, "aria-describedby": `${field}-error rate-help` } : { "aria-describedby": "rate-help" });
  return (
    <>
      <div className="grid gap-4 @[560px]:grid-cols-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="hourly-rate">{label} ({currency})</Label>
          <Input ref={rateRef} id="hourly-rate" name="rate" inputMode="decimal" autoComplete="off" maxLength={64} placeholder="No rate" value={fields.rate} onChange={(e) => onChange({ rate: e.target.value })} {...aria("rate")} />
          <FieldError id="rate-error" message={errorAt("rate")} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="rate-starts">Starts</Label>
          <NativeSelect id="rate-starts" name="starts" value={fields.starts} onChange={(e) => onChange({ starts: e.target.value === "date" ? "date" : "beginning" })} {...(fields.starts === "beginning" && aria("from"))}>
            <option value="date">On a date</option>
            <option value="beginning">From the beginning</option>
          </NativeSelect>
          {fields.starts === "beginning" && <FieldError id="from-error" message={errorAt("from")} />}
        </div>
        {fields.starts === "date" && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="rate-date">Start date</Label>
            <Input id="rate-date" name="date" type="date" required min="2000-01-01" max={today} value={fields.date} onChange={(e) => onChange({ date: e.target.value })} {...aria("from")} />
            <FieldError id="from-error" message={errorAt("from")} />
          </div>
        )}
      </div>
      <FormError message={errorAt()} />
      <p id="rate-help" className="text-xs text-muted-foreground">
        {/* One string: split in two, the browser places some letters a fraction of a pixel elsewhere. */}
        {`This rate applies from its start until the next rate starts. ${PAST}`}
      </p>
    </>
  );
}

/** Every scope's, so only Settings says it. */
function KeptRates({ currency, kept }: Pick<RateView, "currency" | "kept">) {
  if (kept.length === 0) return null;
  return (
    <p className="text-sm text-muted-foreground">
      Rates in {LIST.format(kept)} are kept, but don&apos;t apply while the currency is {currency}.
    </p>
  );
}

type RateListProps = { rates: RateRow[]; none: React.ReactNode; onChange: (rate: RateRow) => void; onRemove: (rate: RateRow) => void };

function RateList({ rates, none, onChange, onRemove }: RateListProps) {
  if (rates.length === 0) return <p className="text-sm text-muted-foreground">{none}</p>;
  return (
    <ul aria-labelledby="rate-history" className="divide-y rounded-md border">
      {rates.map((rate) => (
        <li key={rate.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2 text-sm">
          <span className="tabular-nums">{rate.label}</span>
          <span className="flex gap-1">
            <Button variant="outline" size="sm" aria-label={`Change ${rate.label}`} onClick={() => onChange(rate)}>Change</Button>
            <Button variant="destructive" size="sm" aria-label={`Remove ${rate.label}`} onClick={() => onRemove(rate)}>Remove</Button>
          </span>
        </li>
      ))}
    </ul>
  );
}
