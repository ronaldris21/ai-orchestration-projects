-- concurrently: CLK-135
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "time_entries_workspace_id_id_key" ON "time_entries" USING btree ("workspace_id","id");
