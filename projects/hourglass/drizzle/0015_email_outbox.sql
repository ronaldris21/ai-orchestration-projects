CREATE TABLE "email_outbox" (
	"id" uuid PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"recipient_key" text NOT NULL,
	"sealed" text,
	"state" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"settled_at" timestamp with time zone,
	"provider_id" text,
	"failure" text,
	CONSTRAINT "email_outbox_kind" CHECK ("email_outbox"."kind" ~ '^[a-z][a-z0-9-]{0,39}$'),
	CONSTRAINT "email_outbox_recipient_key" CHECK (char_length("email_outbox"."recipient_key") = 43),
	CONSTRAINT "email_outbox_state" CHECK ("email_outbox"."state" in ('pending', 'sent', 'failed')),
	CONSTRAINT "email_outbox_failure" CHECK (char_length("email_outbox"."failure") <= 40),
	CONSTRAINT "email_outbox_settled" CHECK ((("email_outbox"."state" = 'pending') = ("email_outbox"."sealed" is not null)) and (("email_outbox"."state" = 'pending') = ("email_outbox"."settled_at" is null)))
);
--> statement-breakpoint
CREATE INDEX "email_outbox_due_idx" ON "email_outbox" USING btree ("next_attempt_at") WHERE "email_outbox"."state" = 'pending';--> statement-breakpoint
CREATE INDEX "email_outbox_recipient_idx" ON "email_outbox" USING btree ("recipient_key","created_at");--> statement-breakpoint
CREATE INDEX "email_outbox_kind_idx" ON "email_outbox" USING btree ("kind","created_at");