CREATE TABLE "login_attempts" (
	"key" text PRIMARY KEY NOT NULL,
	"attempts" integer NOT NULL,
	"window_ends_at" timestamp with time zone NOT NULL,
	"blocked_until" timestamp with time zone,
	CONSTRAINT "login_attempts_key_digest" CHECK (char_length("login_attempts"."key") = 43),
	CONSTRAINT "login_attempts_attempts_nonneg" CHECK ("login_attempts"."attempts" >= 0)
);
--> statement-breakpoint
CREATE INDEX "login_attempts_window_ends_at_idx" ON "login_attempts" USING btree ("window_ends_at");