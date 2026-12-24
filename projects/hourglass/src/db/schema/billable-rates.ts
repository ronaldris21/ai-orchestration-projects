// Hourly rates (owner: CLK-24). Members must never receive one, so only src/server/rates.ts reads this table.
import { sql } from "drizzle-orm";
import { bigint, check, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { user } from "./auth";
import { projects } from "./clients-projects";
import { workspaces } from "./workspaces";

const tz = { withTimezone: true } as const;

/**
 * What an hour costs from `effective_from` until the next rate of the same scope and currency starts. The scope is a
 * project, a person, or the whole workspace when both are null. A row's value, start, currency and author are never
 * edited: a correction, move or removal sets `replaced_at` once and keeps the row.
 */
export const billableRates = pgTable(
  "billable_rates",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }),
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
    currency: text("currency").notNull(),
    /** In the currency's minor unit. Null means no rate at this scope until the next start. */
    rateMinor: integer("rate_minor"),
    effectiveFrom: timestamp("effective_from", tz).notNull(),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", tz).notNull().defaultNow(),
    /** Null while the rate is in force. */
    replacedAt: timestamp("replaced_at", tz),
    replacedBy: text("replaced_by").references(() => user.id, { onDelete: "set null" }),
  },
  (t) => [
    index("billable_rates_scope_idx").on(t.workspaceId, t.projectId, t.userId, t.effectiveFrom),
    uniqueIndex("billable_rates_in_force_key")
      .on(
        t.workspaceId,
        sql`coalesce(${t.projectId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
        sql`coalesce(${t.userId}, '')`,
        t.currency,
        t.effectiveFrom,
      )
      .where(sql`${t.replacedAt} is null`),
    check("billable_rates_one_scope", sql`num_nonnulls(${t.projectId}, ${t.userId}) <= 1`),
    check("billable_rates_currency_code", sql`${t.currency} ~ '^[A-Z]{3}$'`),
    check("billable_rates_rate_range", sql`${t.rateMinor} between 0 and 1000000000`),
    check("billable_rates_effective_from_floor", sql`${t.effectiveFrom} >= '2000-01-01 00:00:00+00'`),
  ],
);
