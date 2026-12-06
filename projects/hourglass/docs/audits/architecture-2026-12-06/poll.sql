\set u random(51, 10050)
select s.*, u.* from session s left join "user" u on u.id = s.user_id where s.token = md5('tok' || :u || '-1') limit 1;
select w.id, w.name, m.role from workspace_members m join workspaces w on w.id = m.workspace_id where m.user_id = 'u' || :u limit 1;
select * from time_entries where user_id = 'u' || :u and ended_at is null limit 1;
