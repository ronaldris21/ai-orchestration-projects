-- CLK-61 hot queries, shaped like the SQL Drizzle and better-auth send. Throwaway DB on db-dev only.
\pset pager off
\set big '''00000000-0000-0000-0000-0000000000b1'''
\echo '### Q1 getSession (better-auth findSession: session joined to user by token)'
explain (analyze, buffers, costs off, summary on)
select s.*, u.* from session s left join "user" u on u.id = s.user_id where s.token = md5('tok7-1') limit 1;

\echo '### Q2 resolveMembership (active workspace)'
explain (analyze, buffers, costs off, summary on)
select w.id, w.name, m.role from workspace_members m join workspaces w on w.id = m.workspace_id
where m.user_id = 'u7' and m.workspace_id = :big limit 1;

\echo '### Q3 listMemberships (fallback when active workspace is unset)'
explain (analyze, buffers, costs off, summary on)
select w.id, w.name, m.role from workspace_members m join workspaces w on w.id = m.workspace_id
where m.user_id = 'u7' order by m.created_at, w.name;

\echo '### Q4 getRunning (polled every 5 s per visible tab)'
explain (analyze, buffers, costs off, summary on)
select * from time_entries where workspace_id = :big and user_id = 'u10' and ended_at is null limit 1;

\echo '### Q5 stopRunning (any workspace, FOR UPDATE)'
begin;
explain (analyze, buffers, costs off, summary on)
select * from time_entries where user_id = 'u10' and ended_at is null limit 1 for update;
rollback;

\echo '### Q6 listEntries: two-week page for one user in the big workspace'
explain (analyze, buffers, costs off, summary on)
select * from time_entries where workspace_id = :big and user_id = 'u7'
  and started_at >= '2026-11-16 06:00+00' and started_at < '2026-11-30 06:00+00'
order by started_at desc, id desc;

\echo '### Q7 hasFinishedEntriesBefore'
explain (analyze, buffers, costs off, summary on)
select id from time_entries where workspace_id = :big and user_id = 'u7' and started_at < '2026-11-16 06:00+00'
  and ended_at is not null limit 1;

\echo '### Q8 reports (not built yet): workspace-wide month summary by user'
explain (analyze, buffers, costs off, summary on)
select user_id, sum(duration_seconds) from time_entries
where workspace_id = :big and started_at >= '2026-11-01' and started_at < '2026-12-01' group by user_id;

\echo '### Q9 reports: whole year, every user, by day'
explain (analyze, buffers, costs off, summary on)
select date_trunc('day', started_at at time zone 'America/Chicago') d, sum(duration_seconds) from time_entries
where workspace_id = :big and started_at >= '2026-01-01' and started_at < '2027-01-01' group by 1;

\echo '### Q10 FK check on user delete: time_entries.created_by (ON DELETE SET NULL)'
explain (analyze, buffers, costs off, summary on)
select 1 from time_entries where created_by = 'u9000';

\echo '### Q11 FK check on user delete: time_entries.user_id (NO ACTION)'
explain (analyze, buffers, costs off, summary on)
select 1 from time_entries where user_id = 'u9000';

\echo '### Q12 FK check on user delete: workspace_invites.invited_by'
explain (analyze, buffers, costs off, summary on)
select 1 from workspace_invites where invited_by = 'u9000';

\echo '### Q13 listProjects with search in the big workspace'
explain (analyze, buffers, costs off, summary on)
select p.*, c.name from projects p left join clients c on c.id = p.client_id and c.workspace_id = p.workspace_id
where p.workspace_id = :big and p.archived_at is null and p.name ilike '%ject 3%' order by lower(p.name), p.id;

\echo '### Q14 listMembers in the big workspace'
explain (analyze, buffers, costs off, summary on)
select u.id, u.name, u.email, m.role from workspace_members m join "user" u on u.id = m.user_id
where m.workspace_id = :big order by m.created_at;

\echo '### index usage after the run'
select indexrelname, idx_scan from pg_stat_user_indexes where schemaname = 'public' order by relname, indexrelname;
