CREATE TABLE "billing_open_checkouts" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"checkout_id" uuid NOT NULL,
	CONSTRAINT "billing_open_checkouts_checkout_id_unique" UNIQUE("checkout_id")
);
--> statement-breakpoint
ALTER TABLE "billing_open_checkouts" ADD CONSTRAINT "billing_open_checkouts_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_open_checkouts" ADD CONSTRAINT "billing_open_checkouts_checkout_id_billing_checkouts_id_fk" FOREIGN KEY ("checkout_id") REFERENCES "public"."billing_checkouts"("id") ON DELETE no action ON UPDATE no action;