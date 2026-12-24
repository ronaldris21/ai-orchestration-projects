CREATE TABLE "billable_rates" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "billable_rates_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"workspace_id" uuid NOT NULL,
	"project_id" uuid,
	"user_id" text,
	"currency" text NOT NULL,
	"rate_minor" integer,
	"effective_from" timestamp with time zone NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"replaced_at" timestamp with time zone,
	"replaced_by" text,
	CONSTRAINT "billable_rates_one_scope" CHECK (num_nonnulls("billable_rates"."project_id", "billable_rates"."user_id") <= 1),
	CONSTRAINT "billable_rates_currency_code" CHECK ("billable_rates"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "billable_rates_rate_range" CHECK ("billable_rates"."rate_minor" between 0 and 1000000000),
	CONSTRAINT "billable_rates_effective_from_floor" CHECK ("billable_rates"."effective_from" >= '2000-01-01 00:00:00+00')
);
--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "currency" text DEFAULT 'USD' NOT NULL;--> statement-breakpoint
ALTER TABLE "billable_rates" ADD CONSTRAINT "billable_rates_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billable_rates" ADD CONSTRAINT "billable_rates_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billable_rates" ADD CONSTRAINT "billable_rates_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billable_rates" ADD CONSTRAINT "billable_rates_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billable_rates" ADD CONSTRAINT "billable_rates_replaced_by_user_id_fk" FOREIGN KEY ("replaced_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "billable_rates_scope_idx" ON "billable_rates" USING btree ("workspace_id","project_id","user_id","effective_from");--> statement-breakpoint
CREATE UNIQUE INDEX "billable_rates_in_force_key" ON "billable_rates" USING btree ("workspace_id",coalesce("project_id", '00000000-0000-0000-0000-000000000000'::uuid),coalesce("user_id", ''),"currency","effective_from") WHERE "billable_rates"."replaced_at" is null;