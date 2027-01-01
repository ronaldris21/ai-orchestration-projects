// better-auth tables (owner: CLK-3). Table and field names are better-auth's defaults so its Drizzle adapter maps them
// without configuration. Timestamps are timestamptz, per project convention.
import { boolean, index, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

const tz = { withTimezone: true } as const;
const createdAt = () => timestamp("created_at", tz).notNull().defaultNow();
const updatedAt = () =>
  timestamp("updated_at", tz)
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

export const prefWeekStart = pgEnum("pref_week_start", ["monday", "sunday", "saturday"]);
export const prefDateFormat = pgEnum("pref_date_format", ["MM/DD/YYYY", "DD/MM/YYYY", "YYYY-MM-DD"]);
export const prefTimeFormat = pgEnum("pref_time_format", ["12h", "24h"]);
export const prefDurationFormat = pgEnum("pref_duration_format", ["full", "compact", "decimal"]);

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  /** True: no session until `emailVerified` is true (src/server/email-proof.ts). False for every account that existed before the column. */
  mustConfirmEmail: boolean("must_confirm_email").notNull().default(false),
  image: text("image"),
  /** IANA time zone used to display times, e.g. "America/Chicago". */
  timezone: text("timezone").notNull().default("UTC"),
  weekStart: prefWeekStart("week_start").notNull().default("monday"),
  dateFormat: prefDateFormat("date_format").notNull().default("MM/DD/YYYY"),
  timeFormat: prefTimeFormat("time_format").notNull().default("12h"),
  durationFormat: prefDurationFormat("duration_format").notNull().default("full"),
  /**
   * Set: the person deleted their account (src/server/account-deletion.ts). The row stays, emptied, because a team's
   * time entries point to it. better-auth doesn't know the column. Code that acts for a person checks it: `holdAccount`.
   */
  deletedAt: timestamp("deleted_at", tz),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: timestamp("expires_at", tz).notNull(),
    token: text("token").notNull().unique(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /**
     * The workspace this session is acting in. Not a foreign key on purpose (the workspaces table imports this file).
     * getContext() only honours it when the user is still a member; otherwise it falls back to their oldest membership.
     */
    activeWorkspaceId: uuid("active_workspace_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("session_user_id_idx").on(t.userId)],
);

export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", tz),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", tz),
    scope: text("scope"),
    password: text("password"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("account_user_id_idx").on(t.userId)],
);

export const verification = pgTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", tz).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("verification_identifier_idx").on(t.identifier)],
);
