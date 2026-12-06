\pset pager off
\timing on
\echo '### write-blocking time of a plain CREATE INDEX on time_entries (what a Drizzle migration does)'
create index audit_ws_started on time_entries (workspace_id, started_at);
analyze time_entries;
\echo '### Q9 again with (workspace_id, started_at)'
explain (analyze, buffers, costs off, summary on)
select date_trunc('day', started_at at time zone 'America/Chicago') d, sum(duration_seconds) from time_entries
where workspace_id = '00000000-0000-0000-0000-0000000000b1' and started_at >= '2026-01-01' and started_at < '2027-01-01' group by 1;
\echo '### Q8 again'
explain (analyze, buffers, costs off, summary on)
select user_id, sum(duration_seconds) from time_entries
where workspace_id = '00000000-0000-0000-0000-0000000000b1' and started_at >= '2026-11-01' and started_at < '2026-12-01' group by user_id;
