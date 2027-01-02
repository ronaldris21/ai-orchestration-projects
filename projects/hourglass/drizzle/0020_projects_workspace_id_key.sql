-- concurrently: CLK-135
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "projects_workspace_id_id_key" ON "projects" USING btree ("workspace_id","id");
