CREATE TABLE "billing_fake_records" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"data" jsonb NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "billing_fake_records_kind_known" CHECK ("billing_fake_records"."kind" in ('checkout', 'subscription'))
);
