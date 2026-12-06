import { pgTable, text } from "drizzle-orm/pg-core";

/** Key/value facts about the deployed app (schema version markers, install info). Not customer data. */
export const appMeta = pgTable("app_meta", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});
