-- CLK-61 audit seed: one large workspace plus many small ones. Runs only on a throwaway DB on db-dev.
\timing on
set client_min_messages = warning;

insert into "user"(id, name, email, timezone)
select 'u' || g, 'User ' || g, 'u' || g || '@example.test', 'America/Chicago' from generate_series(1, 10050) g;

insert into session(id, expires_at, token, user_id, active_workspace_id)
select 's' || g || '-' || k, now() + interval '30 days', md5('tok' || g || '-' || k), 'u' || g, null
from generate_series(1, 10050) g, generate_series(1, 2) k;

insert into workspaces(id, name) values ('00000000-0000-0000-0000-0000000000b1', 'Big agency');
insert into workspaces(name) select 'ws' || g from generate_series(1, 2000) g;

insert into workspace_members(workspace_id, user_id, role)
select '00000000-0000-0000-0000-0000000000b1', 'u' || g, (case when g = 1 then 'owner' else 'member' end)::workspace_role
from generate_series(1, 50) g;

with w as (select id, row_number() over (order by name) rn from workspaces where name like 'ws%')
insert into workspace_members(workspace_id, user_id, role)
select w.id, 'u' || (50 + (w.rn - 1) * 5 + k), (case when k = 1 then 'owner' else 'member' end)::workspace_role
from w, generate_series(1, 5) k;

update session s set active_workspace_id = m.workspace_id from workspace_members m where m.user_id = s.user_id;

-- Catalog: big workspace 200 clients / 1000 projects / 300 tags; small ones 3 / 5 / 5.
insert into clients(workspace_id, name) select '00000000-0000-0000-0000-0000000000b1', 'Client ' || g from generate_series(1, 200) g;
insert into clients(workspace_id, name) select w.id, 'Client ' || k from workspaces w, generate_series(1, 3) k where w.name like 'ws%';
insert into projects(workspace_id, client_id, name, color)
select c.workspace_id, c.id, 'Project ' || k, '#336699' from clients c, generate_series(1, 5) k
where c.workspace_id = '00000000-0000-0000-0000-0000000000b1';
insert into projects(workspace_id, client_id, name, color)
select w.id, null, 'Project ' || k, '#336699' from workspaces w, generate_series(1, 5) k where w.name like 'ws%';
insert into tags(workspace_id, name) select '00000000-0000-0000-0000-0000000000b1', 'tag ' || g from generate_series(1, 300) g;
insert into tags(workspace_id, name) select w.id, 'tag ' || k from workspaces w, generate_series(1, 5) k where w.name like 'ws%';

-- Big workspace: 50 users x 3 years x 6 entries/day = 328,500 entries.
insert into time_entries(workspace_id, user_id, description, started_at, ended_at, duration_seconds, billable, created_by)
select '00000000-0000-0000-0000-0000000000b1', 'u' || u, 'task ' || ((d * 6 + s) % 500), x.ts, x.ts + make_interval(secs => x.dur), x.dur, s % 2 = 0, 'u' || u
from generate_series(1, 50) u, generate_series(0, 1094) d, generate_series(0, 5) s,
lateral (select timestamptz '2024-01-01 08:00:00+00' + make_interval(days => d, hours => s) as ts,
                1800 + ((u * 7 + d * 13 + s * 17) % 1800) as dur) x;

-- Small workspaces: 10,000 users x 180 entries = 1.8M entries.
insert into time_entries(workspace_id, user_id, description, started_at, ended_at, duration_seconds, billable, created_by)
select m.workspace_id, m.user_id, 'work ' || k, x.ts, x.ts + make_interval(secs => x.dur), x.dur, false, m.user_id
from workspace_members m join workspaces w on w.id = m.workspace_id and w.name like 'ws%', generate_series(0, 179) k,
lateral (select timestamptz '2025-06-01 09:00:00+00' + make_interval(days => k * 2, hours => k % 8) as ts,
                900 + ((k * 37) % 5400) as dur) x;

-- 10% of users have a running timer.
insert into time_entries(workspace_id, user_id, description, started_at, created_by)
select m.workspace_id, m.user_id, 'running', date_trunc('second', now()) - interval '1 hour', m.user_id
from workspace_members m where (substr(m.user_id, 2)::int % 10) = 0;

vacuum analyze;
select relname, n_live_tup from pg_stat_user_tables order by n_live_tup desc limit 8;
select pg_size_pretty(pg_total_relation_size('time_entries')) as time_entries_total,
       pg_size_pretty(pg_indexes_size('time_entries')) as time_entries_indexes;
