import "server-only";
// What a time entry is worth: SQL for a query over `time_entries`. Rules: docs/schema-contract.md, "Money".
// Neither expression checks a role. Take the currency only from `readCurrency` in ./rates; when that is null (a
// member), leave both out of the query.
import { sql, type SQL } from "drizzle-orm";

// The entry's columns are written as text. In a select with no join, Drizzle drops the table name from a column placed
// directly in a selected `sql` value, and `workspace_id` would then mean the rate row's own.
const inForceAtStart = (scope: SQL, currency: string): SQL => sql`(select r.rate_minor from billable_rates r
  where r.workspace_id = time_entries.workspace_id and ${scope} and r.currency = ${currency}
    and r.replaced_at is null and r.effective_from <= time_entries.started_at
  order by r.effective_from desc limit 1)`;

/** The project's rate, else the person's, else the workspace's. An empty rate falls through; null = none in any scope. */
export const entryRateMinor = (currency: string): SQL<number | null> => sql<number | null>`coalesce(
  ${inForceAtStart(sql`r.project_id = time_entries.project_id and r.user_id is null`, currency)},
  ${inForceAtStart(sql`r.project_id is null and r.user_id = time_entries.user_id`, currency)},
  ${inForceAtStart(sql`r.project_id is null and r.user_id is null`, currency)})`;

/** Rounded half-up once per entry. "0" when not billable; null when billable with no rate, or still running. */
export const entryAmountMinor = (currency: string): SQL<string | null> => sql<string | null>`case when time_entries.billable
  then (time_entries.duration_seconds::bigint * ${entryRateMinor(currency)} + 1800) / 3600 else 0 end`;
