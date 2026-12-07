ALTER TABLE "time_entries" ADD COLUMN "project_id" uuid CONSTRAINT "time_entries_project_id_projects_id_fk" REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;
