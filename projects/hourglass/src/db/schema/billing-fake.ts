// Billing (owner: CLK-458): the records of the test provider, which stands in for a real one in development, tests and
// previews. Always empty in production. Only src/server/billing/providers/fake.ts reads or writes it. Its own file, so
// that a product without the test provider leaves it out.
import { sql } from "drizzle-orm";
import { check, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";

export const billingFakeRecords = pgTable(
  "billing_fake_records",
  {
    id: text("id").primaryKey(),
    kind: text("kind").$type<"checkout" | "subscription">().notNull(),
    data: jsonb("data").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  },
  (t) => [check("billing_fake_records_kind_known", sql`${t.kind} in ('checkout', 'subscription')`)],
);
