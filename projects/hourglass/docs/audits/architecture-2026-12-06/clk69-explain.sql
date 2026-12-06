-- CLK-69: the three queries the reports index must serve, copied from explain.sql (Q6, Q8, Q9). Throwaway DB on db-dev only.
\pset pager off
\set big '''00000000-0000-0000-0000-0000000000b1'''
\echo '### Q6 listEntries: two-week page for one user in the big workspace (per-user index should still win)'
explain (analyze, buffers, costs off, summary on)
select * from time_entries where workspace_id = :big and user_id = 'u7'
  and started_at >= '2026-11-16 06:00+00' and started_at < '2026-11-30 06:00+00'
order by started_at desc, id desc;

\echo '### Q8 reports: workspace-wide month summary by user'
explain (analyze, buffers, costs off, summary on)
select user_id, sum(duration_seconds) from time_entries
where workspace_id = :big and started_at >= '2026-11-01' and started_at < '2026-12-01' group by user_id;

\echo '### Q9 reports: whole year, every user, by day'
explain (analyze, buffers, costs off, summary on)
select date_trunc('day', started_at at time zone 'America/Chicago') d, sum(duration_seconds) from time_entries
where workspace_id = :big and started_at >= '2026-01-01' and started_at < '2027-01-01' group by 1;
