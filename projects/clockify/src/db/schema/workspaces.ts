// TEMPORARY STUB (CLK-5): stands in for CLK-3's `workspaces` table so CLK-5 can build against the schema contract.
// Dropped when CLK-5 rebases onto t/CLK-3-auth-workspaces. Never merge this file.
import { pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const workspaces = pgTable("workspaces", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
