-- concurrently: CLK-69
CREATE INDEX CONCURRENTLY IF NOT EXISTS "time_entries_workspace_started_idx" ON "time_entries" USING btree ("workspace_id","started_at") INCLUDE ("user_id","duration_seconds","billable");
