// The product's columns on base tables. schema/auth.ts and schema/workspaces.ts spread them in, and schema/index.ts
// exports this file, because drizzle-kit creates only an enum it can see.
import { pgEnum, text } from "drizzle-orm/pg-core";

export const prefDurationFormat = pgEnum("pref_duration_format", ["full", "compact", "decimal"]);

export const userColumns = { durationFormat: prefDurationFormat("duration_format").notNull().default("full") };

export const workspaceColumns = { currency: text("currency").notNull().default("USD") };
