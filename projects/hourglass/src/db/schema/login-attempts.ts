// Login counter (owner: CLK-47): one row per account key, written only after a failed attempt. The key is a digest of
// the email, so there is no FK to `user` and a row exists for any well-formed email whether or not an account has it.
// Rows are deleted by the limiter's sweep only after their own window has ended.
import { sql } from "drizzle-orm";
import { check, index, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

export const loginAttempts = pgTable(
  "login_attempts",
  {
    /** sha256 base64url of `"acct\0" + email`: always 43 characters. */
    key: text("key").primaryKey(),
    attempts: integer("attempts").notNull(),
    windowEndsAt: timestamp("window_ends_at", { withTimezone: true }).notNull(),
    blockedUntil: timestamp("blocked_until", { withTimezone: true }),
  },
  (t) => [
    check("login_attempts_key_digest", sql`char_length(${t.key}) = 43`),
    check("login_attempts_attempts_nonneg", sql`${t.attempts} >= 0`),
    index("login_attempts_window_ends_at_idx").on(t.windowEndsAt),
  ],
);
