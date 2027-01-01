CREATE TYPE "public"."billing_subscription_status" AS ENUM('incomplete', 'trialing', 'active', 'past_due', 'paused', 'unpaid', 'canceled');--> statement-breakpoint
CREATE SEQUENCE "public"."billing_sync_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE TABLE "billing_checkouts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"price_key" text NOT NULL,
	"seats" integer NOT NULL,
	"trial_days" integer NOT NULL,
	"external_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "billing_checkouts_seats_positive" CHECK ("billing_checkouts"."seats" > 0),
	CONSTRAINT "billing_checkouts_trial_days_nonneg" CHECK ("billing_checkouts"."trial_days" >= 0)
);
--> statement-breakpoint
CREATE TABLE "billing_events" (
	"provider" text NOT NULL,
	"event_id" text NOT NULL,
	"type" text NOT NULL,
	"subscription_id" text,
	"occurred_at" timestamp with time zone,
	"received_at" timestamp with time zone NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"finished_at" timestamp with time zone,
	"outcome" text,
	CONSTRAINT "billing_events_provider_event_id_pk" PRIMARY KEY("provider","event_id"),
	CONSTRAINT "billing_events_type_length" CHECK (char_length("billing_events"."type") <= 100),
	CONSTRAINT "billing_events_outcome_known" CHECK ("billing_events"."outcome" in ('applied', 'ignored', 'unknown_subscription', 'gave_up')),
	CONSTRAINT "billing_events_finished_with_outcome" CHECK (("billing_events"."finished_at" is null) = ("billing_events"."outcome" is null))
);
--> statement-breakpoint
CREATE TABLE "billing_subscriptions" (
	"provider" text NOT NULL,
	"external_id" text NOT NULL,
	"workspace_id" uuid,
	"customer_id" text NOT NULL,
	"price_key" text,
	"status" "billing_subscription_status" NOT NULL,
	"seats" integer NOT NULL,
	"unit_amount_minor" integer,
	"currency" text,
	"interval" text,
	"trial_end" timestamp with time zone,
	"period_end" timestamp with time zone,
	"cancel_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"past_due_since" timestamp with time zone,
	"synced_seq" bigint NOT NULL,
	"synced_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"seats_retry_at" timestamp with time zone,
	CONSTRAINT "billing_subscriptions_provider_external_id_pk" PRIMARY KEY("provider","external_id"),
	CONSTRAINT "billing_subscriptions_seats_nonneg" CHECK ("billing_subscriptions"."seats" >= 0),
	CONSTRAINT "billing_subscriptions_unit_amount_nonneg" CHECK ("billing_subscriptions"."unit_amount_minor" >= 0),
	CONSTRAINT "billing_subscriptions_currency_code" CHECK ("billing_subscriptions"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "billing_subscriptions_interval_known" CHECK ("billing_subscriptions"."interval" in ('month', 'year'))
);
--> statement-breakpoint
ALTER TABLE "billing_checkouts" ADD CONSTRAINT "billing_checkouts_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_subscriptions" ADD CONSTRAINT "billing_subscriptions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "billing_checkouts_workspace_created_idx" ON "billing_checkouts" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "billing_events_due_idx" ON "billing_events" USING btree ("due_at") WHERE "billing_events"."finished_at" is null;--> statement-breakpoint
CREATE INDEX "billing_subscriptions_workspace_idx" ON "billing_subscriptions" USING btree ("workspace_id");