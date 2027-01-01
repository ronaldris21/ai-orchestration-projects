// Messages waiting to be sent, and for 30 days what became of them (owner: CLK-452, src/server/email/). Only outbox.ts
// there names this table. `sealed` is the whole message, encrypted; the database refuses a settled row that still has it.
// No workspace_id and no FK: a message can exist before any workspace.
import { sql } from "drizzle-orm";
import { check, index, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

const tz = { withTimezone: true } as const;

export const emailOutbox = pgTable(
  "email_outbox",
  {
    /** Made by the app. Also the provider's idempotency key and part of the encryption. */
    id: uuid("id").primaryKey(),
    kind: text("kind").notNull(),
    /** HMAC of the address, for the limits: 43 characters that can't be matched to an address without the secret. */
    recipientKey: text("recipient_key").notNull(),
    sealed: text("sealed"),
    state: text("state", { enum: ["pending", "sent", "failed"] }).notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    /** When it is due, and while it is being sent the end of that attempt's lease. */
    nextAttemptAt: timestamp("next_attempt_at", tz).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", tz).notNull(),
    createdAt: timestamp("created_at", tz).notNull().defaultNow(),
    settledAt: timestamp("settled_at", tz),
    providerId: text("provider_id"),
    /** A code from our own list, never the provider's words. */
    failure: text("failure"),
  },
  (t) => [
    check("email_outbox_kind", sql`${t.kind} ~ '^[a-z][a-z0-9-]{0,39}$'`),
    check("email_outbox_recipient_key", sql`char_length(${t.recipientKey}) = 43`),
    check("email_outbox_state", sql`${t.state} in ('pending', 'sent', 'failed')`),
    check("email_outbox_failure", sql`char_length(${t.failure}) <= 40`),
    check("email_outbox_settled", sql`((${t.state} = 'pending') = (${t.sealed} is not null)) and ((${t.state} = 'pending') = (${t.settledAt} is null))`),
    index("email_outbox_due_idx").on(t.nextAttemptAt).where(sql`${t.state} = 'pending'`),
    index("email_outbox_recipient_idx").on(t.recipientKey, t.createdAt),
    index("email_outbox_kind_idx").on(t.kind, t.createdAt),
  ],
);
