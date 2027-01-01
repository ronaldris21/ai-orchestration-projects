import "server-only";
// What a time entry is worth: SQL for a query over `time_entries`. Rules: docs/schema-contract.md, "Money".
// Nothing here checks a role. Take the currency only from `readCurrency` in ./rates; when that is null (a member), leave
// all of it out of the query.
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

/** One entry at a rate, rounded half-up. Written once, so a sum can't round differently from its lines. */
const atRate = (rate: SQL): SQL => sql`(time_entries.duration_seconds::bigint * ${rate} + 1800) / 3600`;

/** Rounded half-up once per entry. "0" when not billable; null when billable with no rate, or still running. */
export const entryAmountMinor = (currency: string): SQL<string | null> => sql<string | null>`case when time_entries.billable
  then ${atRate(entryRateMinor(currency))} else 0 end`;

const SCOPES = [
  { name: sql`of_project`, scope: sql`r.project_id is not null`, on: sql`of_project.project_id = time_entries.project_id` },
  { name: sql`of_person`, scope: sql`r.user_id is not null`, on: sql`of_person.user_id = time_entries.user_id` },
  { name: sql`of_workspace`, scope: sql`r.project_id is null and r.user_id is null`, on: sql`true` },
];

/**
 * The same lookup for a query that sums many entries. Each scope is one row, with its rates in force in the order they
 * start, so a join adds no rows and an entry finds its rate by position. On 100,000 entries that takes a fraction of the
 * time of a lookup for every entry. None without a currency. The two sums below read what it joins.
 */
export const rateJoins = (currency: string | null): { rates: SQL; on: SQL }[] =>
  currency === null
    ? []
    : SCOPES.map(({ name, scope, on }) => ({
        rates: sql`(select r.workspace_id, r.project_id, r.user_id,
          array_agg(r.effective_from order by r.effective_from) as starts, array_agg(r.rate_minor order by r.effective_from) as minors
          from billable_rates r where ${scope} and r.currency = ${currency} and r.replaced_at is null
          group by r.workspace_id, r.project_id, r.user_id) ${name}`,
        on: sql`${name}.workspace_id = time_entries.workspace_id and ${on}`,
      }));

/** The scope's latest start not after the entry's. Before the first one the position is 0, which holds nothing. */
const scopeRate = ({ name }: (typeof SCOPES)[number]): SQL => sql`${name}.minors[width_bucket(time_entries.started_at, ${name}.starts)]`;
const JOINED_RATE = sql`coalesce(${sql.join(SCOPES.map(scopeRate), sql`, `)})`;

/** What the entries of a row are worth, each rounded before it is added. "0" when none is billable or has a rate. */
export const AMOUNT_SUM = sql<string>`coalesce(sum(${atRate(JOINED_RATE)}) filter (where time_entries.billable), 0)`;
/** The billable seconds of a row that AMOUNT_SUM leaves out, because no rate covers them. */
export const UNPRICED_SECONDS_SUM = sql<string>`coalesce(sum(time_entries.duration_seconds) filter (where time_entries.billable and ${JOINED_RATE} is null), 0)::bigint`;
