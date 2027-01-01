# Which hosts can autonomous coding agents operate safely? (official docs, read 2027-01-01)

Marks: no mark = page opened (through a summarizing fetch tool). † = seen only in a search summary of that page. ‡ = model knowledge, no page opened: check before relying. "None found" = not in the pages read, not proof of absence.

**Verdict.** No host is safe by CLI alone: give the agent a narrow credential, turn on server-side protection, keep admin credentials with the human, and use the guard as the last layer.
Best server-side refusal: Cloud Run + Cloud SQL or ECS + RDS (IAM without delete permissions ‡, deletion protection). Simplest: Render with a non-admin key and protected environments. Only generally available hard spend cap that stops an app's workloads: Railway (AWS has one in a limited rollout). Bare SSH + Docker: only behind a deploy pipeline.

| Host | Token scope / expiry | Hard spend limit | Audit log | CLI logs | Official MCP | DB delete protection |
|---|---|---|---|---|---|---|
| Server + Docker / Kamal | none (SSH user with Docker socket) | not a Docker feature | events: last 256, no actor; `kamal audit` | yes | none for remote engine found | none found |
| Railway | account / workspace / one environment; no read-only, no expiry found | **yes** (stops workloads) | all plans: 48 h to 18 months | yes | yes, destructive | none found (48 h grace) |
| Render | workspace + per resource type, read-only; no expiry found | build minutes only | Pro+, 90 days+ | yes | yes, no delete tools | protected environments |
| Fly.io | org / app / read-only / exec; expiry (default 20 y) | no, alert only | **none** | yes | yes, destructive | none found |
| Cloud Run + Cloud SQL | IAM; 1 h access tokens | Cloud Run only, not SQL | always on | yes | yes (three) | **yes** (with gaps) |
| ECS + RDS | IAM; temporary credentials 15 min to 36 h | none for classic accounts found | CloudTrail 90 days | yes | yes, any API call | RDS **yes**; ECS none found |
| Neon | org / project key; no expiry† | soft cap (1–2 h lag) | on support request† | yes | yes, destructive | protected branches (paid) |

## Server with Docker over SSH, and Kamal
- CLI/API: Docker over SSH needs a remote user with socket access; no scoping is described for SSH, and TLS client keys give root on the host ([protect access](https://docs.docker.com/engine/security/protect-access/)). So no per-project, read-only or expiring token (inference). Kamal [commands](https://kamal-deploy.org/docs/commands/view-all-commands/).
- Audit: `docker events` returns the last 256 events and names no actor ([events](https://docs.docker.com/reference/cli/docker/system/events/)); `kamal audit` shows the audit log from the servers, and `kamal config` **prints secrets** ([commands](https://kamal-deploy.org/docs/commands/view-all-commands/)). Logs: [`kamal app logs`](https://kamal-deploy.org/docs/commands/app/)†.
- MCP: Docker's [MCP Toolkit](https://docs.docker.com/ai/mcp-catalog-and-toolkit/toolkit/)† runs MCP servers; no official one for managing a remote engine, and none for Kamal, found.
- Destructive: [`kamal remove`](https://kamal-deploy.org/docs/commands/remove/)†, [`kamal app remove`](https://kamal-deploy.org/docs/commands/app/)†, [`kamal accessory remove`](https://kamal-deploy.org/docs/commands/accessory/)† (deletes the data directory), [`compose down -v`](https://docs.docker.com/reference/cli/docker/compose/down/)†, [`system prune --volumes`](https://docs.docker.com/reference/cli/docker/system/prune/)†, [`volume rm` / `volume prune`](https://docs.docker.com/reference/cli/docker/volume/)†.

## Railway
- CLI [`railway`](https://docs.railway.com/cli), GraphQL [API](https://docs.railway.com/reference/public-api). Token types: account, workspace, project (one environment), OAuth; no expiry or read-only stated ([same page](https://docs.railway.com/reference/public-api)).
- Spend: hard limit takes all workloads offline; email alert is separate ([usage limits](https://docs.railway.com/reference/usage-limits)). Audit: 48 h Free/Hobby, 30 d Pro, 18 months Enterprise ([audit logs](https://docs.railway.com/enterprise/audit-logs)). Logs: `railway logs -n 100` ([CLI](https://docs.railway.com/cli)).
- MCP: [remote and `railway mcp local`](https://docs.railway.com/ai/mcp-server); restores and deletes backups, removes services and volumes; OAuth picks workspaces/projects; project tokens rejected; no read-only mode documented.
- Destructive CLI: [`delete`](https://docs.railway.com/cli/delete)† / `project delete`, [`environment delete|rm|remove`](https://docs.railway.com/cli/environment), [`service delete`](https://docs.railway.com/cli/service)†, [`volume delete|remove|rm`, `detach`, `files delete`](https://docs.railway.com/cli/volume) (the last refuses agents), [`down`, `bucket delete`, `variable delete`](https://docs.railway.com/cli).
- Destructive API: `projectDelete` (immediate), `projectScheduleDelete` ([projects](https://docs.railway.com/integrations/api/manage-projects)); `volumeDelete`, `volumeInstanceBackupRestore`, `volumeInstanceBackupDelete` ([volumes](https://docs.railway.com/integrations/api/manage-volumes)); `serviceDelete`, `environmentDelete` ‡.
- Data: a deleted volume can be restored for 48 h by an emailed link ([volumes](https://docs.railway.com/reference/volumes)); wiping deletes all backups; restore mounts a new volume and keeps the old one ([backups](https://docs.railway.com/reference/backups)).

## Render
- CLI [`render`](https://render.com/docs/cli-reference), REST [API](https://render.com/docs/api). [Keys](https://render.com/docs/api-keys): one workspace, per-resource Read/Write or "Read only", capped by the creator's role; no expiry or per-project scope described.
- Spend: a limit for pipeline minutes; bandwidth overage is billed ([FAQ](https://render.com/docs/faq)†). [Audit logs](https://render.com/docs/audit-logs): Pro or higher, 90 days or more, API. Logs: `render logs -r <id> --tail` ([CLI](https://render.com/docs/cli-reference)).
- [MCP](https://render.com/docs/mcp-server.md): creates services and databases, changes env vars, deploys, read-only SQL; no delete tools.
- Destructive: `render services|pg|kv|sfs delete` ([CLI](https://render.com/docs/cli-reference)); [`DELETE /v1/services/{id}`](https://api-docs.render.com/reference/delete-service), [`/v1/disks/{id}`](https://api-docs.render.com/reference/delete-disk)†, `/v1/postgres/{id}` ([index](https://api-docs.render.com/llms.txt)†, path ‡), [`/v1/projects/{id}`](https://api-docs.render.com/reference/delete-project)† and environments (only when empty).
- Protection: a [protected environment](https://render.com/docs/projects) stops non-admins deleting resources or reading secrets; `render.yaml` edits still change Blueprint resources. That it binds a non-admin's API key is inference.
- Data: no backups are kept for a deleted database; point-in-time recovery makes a new instance ([backups](https://render.com/docs/postgresql-backups)†).

## Fly.io
- CLI `flyctl`, [Machines API](https://docs.fly.io/machines/api/apps-resource). [Tokens](https://docs.fly.io/security/tokens): app deploy, org, `readonly`, `machine-exec`, ssh; `--expiry`, default 20 years; revocable. Best token model of the PaaS hosts.
- Spend: one alert at 90% and 100%, stops nothing ([billing](https://docs.fly.io/about/billing)†). Audit: "no customer-facing audit log" ([questionnaire](https://fly.io/legal/security-questionnaire/)). Logs: [`fly logs --no-tail`](https://docs.fly.io/flyctl/cmd/fly_logs)†.
- MCP: [mcp.fly.io](https://fly.io/mcp/) (beta) with `delete_app`, `delete_volume`, `delete_postgres_cluster`, scale-down; OAuth limited to approved orgs/apps. Local [`fly mcp server`](https://docs.fly.io/flyctl/cmd/fly_mcp_server)† uses your token.
- Destructive: [`apps destroy`](https://docs.fly.io/apps/delete)† (volumes and snapshots too), [`volumes destroy`](https://fly.io/docs/flyctl/volumes-destroy/)† (24 h window), [`mpg destroy`](https://docs.fly.io/flyctl/cmd/fly_mpg_destroy) (permanent), [`mpg users delete`](https://docs.fly.io/flyctl/cmd/fly_mpg_users_delete)†, `machine destroy` ‡; API [`DELETE /v1/apps/{app}?force=true`](https://docs.fly.io/machines/api/apps-resource), [`DELETE .../volumes/{id}`](https://docs.fly.io/machines/api/volumes-resource).
- Data: no deletion protection found; [`mpg restore`](https://docs.fly.io/flyctl/cmd/fly_mpg_restore)† builds a new cluster.

## Google Cloud Run + Cloud SQL
- CLI `gcloud`, REST APIs. Service account tokens last 1 h by default, 12 h with an org policy ([short-lived credentials](https://docs.cloud.google.com/iam/docs/create-short-lived-credentials-direct)). Scope and read-only come from IAM roles ‡.
- Spend: plain budgets only alert; [spend caps](https://docs.cloud.google.com/billing/docs/how-to/budgets-spend-caps) pause Cloud Run and some AI APIs, not Cloud SQL, and not instantly. Audit: Admin Activity [cannot be disabled](https://docs.cloud.google.com/logging/docs/audit). Logs: [`gcloud run services logs read`](https://docs.cloud.google.com/sdk/gcloud/reference/run/services/logs/read)†.
- MCP: [Cloud Run](https://docs.cloud.google.com/run/docs/reference/mcp)† (list, get, deploy); [Cloud SQL](https://docs.cloud.google.com/sql/docs/postgres/use-cloudsql-mcp)† (SQL, restore; has a `/readonly` endpoint); [gcloud MCP](https://docs.cloud.google.com/sdk/use-gcloud-mcp) (preview, runs any allowed `gcloud`/`bq`, no read-only mode).
- Destructive: [`run services delete`](https://docs.cloud.google.com/run/docs/managing/services)†, [`sql instances delete`](https://docs.cloud.google.com/sql/docs/postgres/delete-instance) (backups go too, except a final backup), [`sql backups restore`](https://docs.cloud.google.com/sql/docs/postgres/backup-recovery/restoring)† (overwrites), [`sql backups delete`](https://docs.cloud.google.com/sdk/gcloud/reference/sql/backups)†, `sql databases delete` ‡, `projects delete` ‡ ([30-day recovery](https://docs.cloud.google.com/resource-manager/docs/creating-managing-projects)).
- Protection: [Cloud SQL deletion protection](https://docs.cloud.google.com/sql/docs/postgres/deletion-protection) (off by default via CLI†). It does **not** stop backup deletion, in-place restore or project deletion; `--no-deletion-protection` turns it off. Cloud Run's `deletion_protection` is a [Terraform setting](https://docs.cloud.google.com/application-design-center/docs/configure-cloud-run)†.

## AWS ECS + RDS
- CLI `aws`, signed APIs. [Access keys](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_credentials_access-keys.html) are long-term; use [temporary credentials](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_credentials_temp_request.html)† (role sessions 1 h default, 12 h max). Scope and read-only via IAM ‡.
- Spend: [budget data refreshes up to 3 times a day](https://docs.aws.amazon.com/cost-management/latest/userguide/bcm-lite-use-budget.html); [actions](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-controls.html)† can apply IAM policies or stop instances. A per-project "spend limit" exists only in a limited-rollout new experience ([same page](https://docs.aws.amazon.com/cost-management/latest/userguide/bcm-lite-use-budget.html)).
- Audit: [CloudTrail event history](https://docs.aws.amazon.com/awscloudtrail/latest/userguide/view-cloudtrail-events.html)†, 90 days. Logs: [`aws logs tail --follow`](https://docs.aws.amazon.com/cli/latest/reference/logs/tail.html)†. MCP: [AWS MCP Server](https://aws.amazon.com/blogs/aws/the-aws-mcp-server-is-now-generally-available/)† `call_aws` runs any API; IAM/SCP can hold it read-only.
- Destructive: [`ecs delete-service --force`](https://docs.aws.amazon.com/cli/latest/reference/ecs/delete-service.html)†, `ecs delete-cluster`†, [`rds delete-db-instance`](https://docs.aws.amazon.com/cli/latest/reference/rds/delete-db-instance.html)† (`--skip-final-snapshot`), [`rds delete-db-cluster`](https://docs.aws.amazon.com/cli/latest/reference/rds/delete-db-cluster.html) (automated backups removed by default), `rds delete-db-*snapshot`, `delete-db-instance-automated-backup`, `cloudformation delete-stack` ‡.
- Protection: [RDS deletion protection](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_DeleteInstance.html)† (on by default from the console only); [restores create a new instance](https://docs.aws.amazon.com/cli/latest/reference/rds/restore-db-instance-from-db-snapshot.html)† with protection off unless asked.

## Neon (database only)
- CLI [`neon`](https://neon.com/docs/cli), REST API. [Keys](https://neon.com/docs/manage/api-keys)†: personal, org, project-scoped; no expiry; no read-only key found.
- Spend: [limit](https://neon.com/docs/introduction/spending-limits)† notifies or suspends; lags 1–2 h, storage still bills. Audit: [on request](https://neon.com/docs/security/hipaa)†. Logs: [`neon logs query`](https://neon.com/docs/cli).
- [MCP](https://neon.com/docs/ai/neon-mcp-server): deletes projects and branches, restores snapshots, removes the spend limit; `?readonly=true`, `?projectId=`; documented for dev/test, not production.
- Destructive: [`projects delete`](https://neon.com/docs/manage/projects) (7-day recovery), [`branches delete|reset|restore`](https://neon.com/docs/cli/branches) (restore overwrites without asking), [`databases delete`, `roles delete`, `snapshots delete|restore`, `api`](https://neon.com/docs/cli) (raw API passthrough), [`orgs spending-limit disable|delete`](https://neon.com/docs/introduction/spending-limits)†.
- Protection: [protected branches](https://neon.com/docs/guides/protected-branches) block delete, reset and project deletion; API `"protected": false` removes it. `restore` is not listed as blocked.

## Guard rules to add
To harden; details kept outside the repository.
