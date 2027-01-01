// Billing (owner: CLK-456): purchases somebody started, our copy of the subscriptions at the payment provider, and the
// events it sent us. No column holds a card, an address, a name or an event's content. Only src/server/billing/ reads
// or writes these tables.
import { sql } from "drizzle-orm";
import { bigint, check, index, integer, pgEnum, pgSequence, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { STATUSES, type Interval } from "@/lib/billing/types";
import { workspaces } from "./workspaces";

const tz = { withTimezone: true } as const;

/** One row per purchase started. Its random id is the reference the provider gives back, so it says whose the purchase is. */
export const billingCheckouts = pgTable(
  "billing_checkouts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    priceKey: text("price_key").notNull(),
    seats: integer("seats").notNull(),
    trialDays: integer("trial_days").notNull(),
    /** The provider's own id, once it has answered. */
    externalId: text("external_id"),
    createdAt: timestamp("created_at", tz).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", tz).notNull(),
  },
  (t) => [
    index("billing_checkouts_workspace_created_idx").on(t.workspaceId, t.createdAt),
    check("billing_checkouts_seats_positive", sql`${t.seats} > 0`),
    check("billing_checkouts_trial_days_nonneg", sql`${t.trialDays} >= 0`),
  ],
);

/**
 * The one checkout of a workspace that can still be paid, or was paid and isn't in our copy yet. Closing one deletes its
 * row here, by `checkout_id`; the row in `billing_checkouts` stays. The primary key keeps the rule, whatever the code does.
 */
export const billingOpenCheckouts = pgTable("billing_open_checkouts", {
  workspaceId: uuid("workspace_id")
    .primaryKey()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  /** No action on delete: a checkout that is still open can't be removed. */
  checkoutId: uuid("checkout_id")
    .notNull()
    .unique()
    .references(() => billingCheckouts.id),
});

export const billingSubscriptionStatus = pgEnum("billing_subscription_status", STATUSES);

/** Gives each question to the provider its number. An answer is kept only if no later question was answered first. */
export const billingSyncSeq = pgSequence("billing_sync_seq");

export const billingSubscriptions = pgTable(
  "billing_subscriptions",
  {
    provider: text("provider").notNull(),
    externalId: text("external_id").notNull(),
    /** Set to null, not deleted, with its workspace: until the provider has stopped, somebody is still charged for it. */
    workspaceId: uuid("workspace_id").references(() => workspaces.id, { onDelete: "set null" }),
    customerId: text("customer_id").notNull(),
    /** Null: a price that isn't in our list. */
    priceKey: text("price_key"),
    status: billingSubscriptionStatus("status").notNull(),
    seats: integer("seats").notNull(),
    unitAmountMinor: integer("unit_amount_minor"),
    currency: text("currency"),
    interval: text("interval").$type<Interval>(),
    trialEnd: timestamp("trial_end", tz),
    periodEnd: timestamp("period_end", tz),
    cancelAt: timestamp("cancel_at", tz),
    endedAt: timestamp("ended_at", tz),
    pastDueSince: timestamp("past_due_since", tz),
    syncedSeq: bigint("synced_seq", { mode: "bigint" }).notNull(),
    syncedAt: timestamp("synced_at", tz).notNull(),
    createdAt: timestamp("created_at", tz).notNull(),
    /** Not before this moment: the next try to tell the provider the number of seats (CLK-463). */
    seatsRetryAt: timestamp("seats_retry_at", tz),
  },
  (t) => [
    primaryKey({ columns: [t.provider, t.externalId] }),
    index("billing_subscriptions_workspace_idx").on(t.workspaceId),
    check("billing_subscriptions_seats_nonneg", sql`${t.seats} >= 0`),
    check("billing_subscriptions_unit_amount_nonneg", sql`${t.unitAmountMinor} >= 0`),
    check("billing_subscriptions_currency_code", sql`${t.currency} ~ '^[A-Z]{3}$'`),
    check("billing_subscriptions_interval_known", sql`${t.interval} in ('month', 'year')`),
  ],
);

/** The inbox: an event says only that something changed for a subscription (CLK-457). */
export const billingEvents = pgTable(
  "billing_events",
  {
    provider: text("provider").notNull(),
    eventId: text("event_id").notNull(),
    type: text("type").notNull(),
    subscriptionId: text("subscription_id"),
    occurredAt: timestamp("occurred_at", tz),
    receivedAt: timestamp("received_at", tz).notNull(),
    dueAt: timestamp("due_at", tz).notNull(),
    attempts: integer("attempts").notNull().default(0),
    finishedAt: timestamp("finished_at", tz),
    outcome: text("outcome").$type<"applied" | "ignored" | "unknown_subscription" | "gave_up">(),
  },
  (t) => [
    primaryKey({ columns: [t.provider, t.eventId] }),
    index("billing_events_due_idx").on(t.dueAt).where(sql`${t.finishedAt} is null`),
    check("billing_events_type_length", sql`char_length(${t.type}) <= 100`),
    check("billing_events_outcome_known", sql`${t.outcome} in ('applied', 'ignored', 'unknown_subscription', 'gave_up')`),
    check("billing_events_finished_with_outcome", sql`(${t.finishedAt} is null) = (${t.outcome} is null)`),
  ],
);
