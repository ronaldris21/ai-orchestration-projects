# Hosting a small SaaS (January 2027)

For: a Next.js 16 app (standalone Docker image, one long-running Node process with a cleanup timer), Postgres 18, Drizzle migrations run by its own deploy script (backup, rehearsal on a copy, expand-only), 1 to 100 paying teams.

**Nothing here is decided.** This is material for a discussion with the owner. A first pass recommended one stack; it is now option B1 below, beside the others.

**All pages read 2027-01-01 (UTC).** Prices are USD per month before tax unless marked. "Not confirmed" means I could not find it in a source I could read. "My view" and "my estimate" are mine, not a vendor's. Many pages were read through a tool that summarises them: re-read a price or limit on the linked page before money depends on it. This is not legal advice.

Companion notes in this folder:

- [hosting-agent-ops.md](hosting-agent-ops.md): which hosts autonomous agents can operate safely.
- [hosting-deploy-from-ci.md](hosting-deploy-from-ci.md): deploying from the Mac, from Actions, or from a private runner.
- [deploy-target-plan.md](deploy-target-plan.md): a plan for the two interfaces of section 6; its section 0 corrects that section.

## Short answer

1. **AWS Amplify does not fit this app today**, in either of its two products. The [relaunched Amplify](https://docs.aws.amazon.com/amplify/latest/userguide/document-history.html) (2026-11-30) runs server code as functions and ships Postgres 17. The older Amplify Hosting supports [Next.js up to 15](https://docs.aws.amazon.com/amplify/hosting/userguide/ssr-amplify-support.html) and cuts responses at [5.72 MB](https://docs.aws.amazon.com/amplify/hosting/userguide/troubleshooting-SSR.html). If AWS is wanted, use containers (ECS Fargate or Lightsail) or a server; in Mexico that means ECS or EC2, with RDS.
2. **Netlify does not fit either**: streamed responses stop at [20 MB](https://docs.netlify.com/build/functions/configuration/) and functions keep no timer.
3. **What runs the app as it is:** anything that keeps one container awake. Railway, Render, Fly.io, Heroku, AWS ECS or Lightsail, Cloud Run with instance-based billing and a minimum of 1, or a server of your own.
4. **Free is for demos only.** No free level found covers an always-awake app, a database with point-in-time recovery and commercial use together.
5. **Money:** about $30 to $100 a month at 10 teams, about $60 to $305 at 100 teams, app and database, for one person on the account and no testing or preview copy (section 4). One server for everything is cheapest and makes you the operator.
6. **Mexico region:** AWS, Google Cloud Run and Oracle have one; Railway, Render, Fly.io, Heroku, Vercel and Neon do not. Latency was measured once, from one machine, which is not a customer's view (section 12). Wherever the app goes, **the database goes in the same region**.
7. **For the framework:** two small interfaces (where the app runs, where the database lives) around the pipeline we already have. Supporting "Docker on a server" and "managed container from an image" covers most of the list.

### Corrected since the first pass

- Vercel can now keep a container running (Daemons, beta), with limits (section 2.3).
- On Railway, the Free plan sleeps and has no custom domain; the Trial does neither ([docs](https://docs.railway.com/reference/pricing/free-trial)). The first pass mixed them.
- Railway's Postgres template is on 18.
- Fly.io has a monthly free allowance and a documented preview workflow.
- Cloud Run in Mexico also needs a load balancer for a custom domain, about $18 a month.

## 1. What a host has to carry (read from the code on `origin/dev` at `ca1edee4`; nothing was run)

| Fact about the app | What it asks of a host |
|---|---|
| One `node server.js` process keeps state in memory: sign-up limits, login delay and in-flight cap, open export slots (`server/rate-limit.ts`, `server/export/send-file.ts`) | One instance. A second one doubles those limits. The login ceiling is in Postgres and survives |
| A purge runs every 60 s inside the process (`instrumentation.ts`); email and billing jobs are planned | The process must stay awake and keep CPU between requests. Hosts that sleep or freeze stop the jobs |
| A CSV export of up to 25 MB is built in memory, then sent in 64 KiB pieces, with up to 5 minutes to read it; 4 at once at most | A response of 25 MB or more, streamed, a request allowed to last about 5 minutes, and roughly 100 MB of spare memory |
| `proxy.ts` answers only under the host of `BETTER_AUTH_URL`, else `APP_URL`; `GET /api/health` passes under any host | Each preview needs both set to its own URL; a proxy in front must keep the `Host` header |
| Per-IP limits work only with `TRUSTED_PROXY_HOPS` set | The host's proxy chain has to be known and set |
| `GET /api/health` checks the database and reports the version | Any HTTP health check can use it, and the pipeline can wait for the new version |

### What in today's pipeline is tied to this one machine

The order is portable: checks, build, test on testing, backup, rehearsal, migrate, swap, health, smoke, swap back. These pieces are not (`scripts/lib/deploy/`):

- **Backup and restore** run `pg_dump` and `pg_restore` inside the local Compose database containers (`database.ts`). A managed database needs `pg_dump` 18 over the network, or the provider's branch.
- **Swap and rollback** recreate a local Compose container with a local image tag (`docker.ts`). A host needs an image in a registry, or its own build from a commit.
- **Lock, history and backups**: the lock is a Postgres advisory lock on the local testing server; history and dumps are files on this disk. Fine while one machine deploys; not if CI deploys.
- **Continuous deploy** is a loop on the Mac (`launchd`) that follows each branch tip.
- **Rehearsal of real data** restores production data onto the machine that deploys. Once production has customers, that machine holds personal data (see `privacy-and-security.md`).

## 2. App hosts

### 2.1 Fit at a glance

| Host | New customers | Runs the app as it is | Near Mexico | Free level and commercial use | App only, always on |
|---|---|---|---|---|---|
| AWS Amplify (new) | Yes | **No**: functions, Postgres 17 | US regions at nearest | [$0 Basic](https://docs.aws.amazon.com/amplify/latest/userguide/pricing.html); backends pause after 7 idle days; no commercial ban seen | $0 / $20 / $45 plan |
| AWS Amplify Hosting (classic) | Yes, but AWS [recommends the new one](https://docs.aws.amazon.com/amplify/hosting/userguide/welcome.html) | **No**: Next.js ≤15, 5.72 MB | US | New accounts: [credits](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/free-tier.html) (up to $200), Free plan ends after 6 months; the Amplify page still advertises [12 months of allowances](https://aws.amazon.com/amplify/amplifyhosting/) | Usage |
| AWS App Runner | [**No**](https://docs.aws.amazon.com/apprunner/latest/dg/apprunner-availability-change.html) | Out | | | |
| AWS ECS Fargate (incl. [Express Mode](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/express-service-overview.html)) | Yes | Yes | **Mexico (Central)** | Account [credits](https://aws.amazon.com/free/) only | about $39 |
| AWS Lightsail | Yes | Yes | US | Credits can be [used](https://aws.amazon.com/free/compute/lightsail/) | [Instance $5 (512 MB) or $7 (1 GB); container $7 (512 MB) or $10 (1 GB)](https://aws.amazon.com/lightsail/pricing/) |
| Netlify | Yes | **No**: 20 MB stream, no timers | US | [Free, commercial use allowed](https://www.netlify.com/platform/) | [$9 to $20](https://www.netlify.com/pricing/) |
| Heroku | Yes, [with a card](https://www.heroku.com/blog/an-update-on-heroku/); now in ["sustaining engineering"](https://heroku.com/blog/march-2026-update/), (still shipping updates) | Yes | US | [No free level](https://www.heroku.com/pricing/) | $7 (Basic, 512 MB) to $50 (Standard-2X, 1 GB) |
| Railway | Yes | Yes | US | [Trial and Free](https://docs.railway.com/reference/pricing/free-trial), $5 of usage; commercial rule not confirmed | about $7 to $12 on [Hobby](https://docs.railway.com/pricing/free-plan) ($5, usage included up to $5); $20 on Pro, which Railway [describes as the plan for production](https://docs.railway.com/pricing/plans) |
| Render | Yes | Yes | US | [Free](https://render.com/docs/free): sleeps, database expires in 30 days, not for production | $7 or $25 |
| Fly.io | Yes | Yes | US | [$5 of usage a month](https://docs.fly.io/about/pricing) with a card, personal organization only | $6.70 (1 GB) |
| Google Cloud Run | Not checked | Yes, with instance billing and a minimum of 1 | **Mexico** | [Monthly allowance](https://cloud.google.com/run/pricing) | about $66 with the load balancer |
| Vercel | Yes | **No**: the timer moves to a daemon (a second image), and Functions [scale out](https://vercel.com/docs/functions/runtimes/container), so the in-memory limits must move to the database | US | Hobby is [non-commercial](https://vercel.com/legal/terms) | Pro $20 per developer |
| Cloudflare | Yes | Workers: **no**. Containers: partly | US, South America | Free Workers; Containers need the [$5 plan](https://developers.cloudflare.com/containers/pricing/) | about $17 to $44 (my estimate) |
| Server of your own (VPS) | Yes | Yes | **Mexico** on AWS EC2 or Oracle | [Oracle Always Free](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm), with idle reclaim | about $24 to $48, database included |

"App only" is one instance with 0.5 to 1 GB and little CPU. The testing app's Compose limit is 768 MB, so a 512 MB size needs a memory check.

### 2.2 The container hosts

| Host | Image and timer | Deploy a chosen build and migrate | Health check | Rollback | Previews per PR | Logs kept | Secrets |
|---|---|---|---|---|---|---|---|
| Railway | [`Dockerfile`](https://docs.railway.com/builds/dockerfiles), long-running | [Pre-deploy command](https://docs.railway.com/deployments/pre-deploy-command), or deploy an [image](https://docs.railway.com/infrastructure-as-code/reference) (private registry [needs Pro](https://docs.railway.com/builds/private-registries)) | [Gates the switch](https://docs.railway.com/deployments/healthchecks) | Image kept [72 h Hobby, 120 h Pro](https://docs.railway.com/pricing/plans) | [Yes](https://docs.railway.com/environments); how its database fills is not confirmed | [7 days, Pro 30](https://docs.railway.com/observability/logs) | Variables, can be [sealed](https://docs.railway.com/variables) |
| Render | Docker, long-running on paid instances | [Deploy hook with image digest](https://render.com/docs/deploying-an-image), [pre-deploy command](https://render.com/docs/deploys) | [Yes](https://render.com/docs/health-checks) | Same image digest; Hobby [5 builds, Pro 15](https://render.com/docs/rollbacks) | Full stack [needs Pro](https://render.com/docs/preview-environments); databases start empty | [7 / 14 / 30 days](https://render.com/docs/logging) | [Variables and groups](https://render.com/docs/configure-environment-variables) |
| Fly.io | Long-running VM | `fly deploy` with an image; [`release_command`](https://docs.fly.io/reference/configuration) | [HTTP checks](https://docs.fly.io/reference/configuration) | Redeploy an older image; config and secrets [not rolled back](https://docs.fly.io/blueprints/rollback-guide) | Own [CI workflow](https://docs.fly.io/blueprints/review-apps-guide), no database | [7 days](https://docs.fly.io/monitoring/search-logs) | Secrets store |
| Heroku | [x86_64 images](https://devcenter.heroku.com/articles/container-registry-and-runtime); restarts [daily](https://devcenter.heroku.com/articles/dyno-restarts); router waits [30 s for the first byte](https://devcenter.heroku.com/articles/limits), then cuts after 55 s without data: a download is fine if the file is built within 30 s and the reader never stalls 55 s | [Release phase](https://devcenter.heroku.com/articles/release-phase), which also runs on rollback | [No HTTP check](https://devcenter.heroku.com/articles/limits), only port binding | Restores [image and config](https://devcenter.heroku.com/articles/releases), not the database; for container apps not confirmed | [Review apps](https://devcenter.heroku.com/articles/github-integration-review-apps), billed | Not confirmed | Config vars |
| Cloud Run | Docker; [instances can be shut down at any time](https://docs.cloud.google.com/run/docs/configuring/billing-settings) | [Job](https://docs.cloud.google.com/run/docs/create-jobs) for migrations, then [deploy without traffic and shift](https://docs.cloud.google.com/run/docs/rollouts-rollbacks-traffic-migration) | [Probes](https://docs.cloud.google.com/run/docs/configuring/healthchecks) | Move traffic to an older revision | Tagged revision URL, no database | [30 days](https://docs.cloud.google.com/logging/quotas) | [Secret Manager](https://docs.cloud.google.com/run/docs/configuring/services/secrets) |
| ECS Fargate | Long-running; Express deploys [canary and autoscales to 20](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/express-service-work.html): set the maximum to 1 | [One-off task](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/standalone-tasks.html) from CI | Load balancer; set `/api/health` | Rolling deploys: [circuit breaker](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/deployment-circuit-breaker.html); Express Mode: [canary with a metric alarm](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/express-service-work.html); or redeploy the old image | None built in | CloudWatch, billed apart | [Secrets Manager or Parameter Store](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/specifying-sensitive-data.html) |
| Lightsail containers | [Long-running, HTTPS and health path](https://docs.aws.amazon.com/lightsail/latest/userguide/amazon-lightsail-container-services-deployments.html) | No one-off task or release phase found | Yes | [Last 50 versions](https://docs.aws.amazon.com/lightsail/latest/userguide/amazon-lightsail-container-services.html); a failed deploy keeps the old one | None | stdout | Plain environment variables |

Downloads of 25 MB: fine on [Cloud Run](https://docs.cloud.google.com/run/quotas) (streaming exempt from the 32 MiB cap) once the [5-minute default request timeout](https://docs.cloud.google.com/run/docs/configuring/request-timeout) is raised, [Railway](https://docs.railway.com/networking/public-networking/specs-and-limits) (15 minutes while data flows), Heroku (within the two limits in the table) and Vercel ([streaming exempt](https://vercel.com/docs/functions/limitations), 300 s by default). On ECS the load balancer's [60 s idle timeout](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/application-load-balancers.html) matters only if data stops flowing. Render and Fly.io: not checked.

Closest regions: Railway [Virginia and California](https://docs.railway.com/reference/deployment-regions); Render [Virginia, Ohio, Oregon](https://render.com/docs/regions); Fly.io [Virginia and California, Dallas closes in 2027](https://docs.fly.io/reference/regions); Heroku [`us` only outside Private Spaces](https://devcenter.heroku.com/articles/regions); Vercel [no Mexico](https://vercel.com/docs/regions); Cloud Run [`northamerica-south1` and Dallas](https://docs.cloud.google.com/run/docs/locations).

Behind any host: Next.js recommends a reverse proxy in front, a fixed `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` when there are several instances, and a `deploymentId` against version skew ([guide](https://nextjs.org/docs/app/guides/self-hosting)). Every background job must be safe to run twice: any host can restart the process, and a second instance or an overlapping deploy runs a second timer.

### 2.3 Hosts that need a design change

- **Vercel.** Containers [scale down when idle](https://vercel.com/docs/functions/runtimes/container). [Daemons](https://vercel.com/docs/daemons) (public beta) keep a container running, but [take no traffic and do not run in previews](https://vercel.com/docs/daemons/limits): the jobs would become a second image. Functions scale out, so the in-memory limits would have to move to the database too. The host builds from the repository; deploying our prebuilt image is not confirmed.
- **Cloudflare Workers.** `proxy.ts` is [experimental in the OpenNext adapter](https://opennext.js.org/cloudflare), timers [exist only inside a request](https://developers.cloudflare.com/workers/runtime-apis/web-standards/) (jobs become [Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/)), 128 MB of memory ([limits](https://developers.cloudflare.com/workers/platform/limits/)), and [D1 is not Postgres](https://developers.cloudflare.com/d1/).
- **Cloudflare Containers.** Timers work while the container lives, but there is [no promise it stays up](https://developers.cloudflare.com/containers/faq/), no Mexico [placement](https://developers.cloudflare.com/containers/platform-details/placement/), and image rollback and HTTP health checks are not confirmed.
- **Netlify.** Next.js runs as functions. Its new long-running [Server](https://docs.netlify.com/build/server/) does not run Next.js, and [`setInterval` does not keep it alive](https://docs.netlify.com/build/server/lifecycle/).
- **Amplify (new).** One compute function for pages, routes and actions, plus a separate one for `proxy.ts` (10 s timeout) ([features](https://docs.aws.amazon.com/amplify/latest/userguide/ssr-supported-features.html)), 60 s timeout ([quotas](https://docs.aws.amazon.com/amplify/latest/userguide/quotas-chapter.html)); the managed database [applies SQL files itself](https://docs.aws.amazon.com/amplify/latest/userguide/deploy-backend.md) on each deploy. No long-running process is my reading of those pages.

### 2.4 A server of your own

A VPS (or Lightsail instance) with Docker runs what we run today. Options for the deploy layer:

| | Our pipeline as it is | [Coolify](https://coolify.io/docs/knowledge-base/rolling-updates) | [Kamal](https://kamal-deploy.org/docs/configuration/proxy/) |
|---|---|---|---|
| What it adds | Nothing new to learn; needs a TLS proxy and remote Docker | Web panel, previews, scheduled [backups](https://coolify.io/docs/databases/backups) (no point-in-time recovery) | Zero-downtime switch, health check, [rollback](https://kamal-deploy.org/docs/commands/rollback/), [pre-deploy hook](https://kamal-deploy.org/docs/hooks/overview/) |
| Watch out | Brief restart on swap | [Several critical advisories in 2026](https://github.com/coollabsio/coolify/security/advisories); a preview can [fall back to production values](https://coolify.io/docs/applications/ci-cd/github/preview-deploy) | Use 2.13.0: [older ones boot a vulnerable proxy](https://github.com/basecamp/kamal/security/advisories/GHSA-4php-9m4f-pxp7). Default response timeout 30 s and buffering on: review for downloads |
| Cost | $0 | Free self-hosted, [Cloud $5](https://coolify.io/pricing) | $0 |

Servers, 2 vCPU / 4 GB: [AWS EC2 `t4g.medium` in Mexico](https://b0.p.awsstatic.com/pricing/2.0/meteredUnitMaps/ec2/USD/current/ec2-ondemand-without-sec-sel/Mexico%20(Central)/Linux/index.json) about $26 plus disk and IP; [Akamai](https://www.akamai.com/cloud/pricing/cpu) $24 (Miami, Dallas); [DigitalOcean](https://www.digitalocean.com/pricing/droplets) $24, backups +20 to 30%; [Lightsail](https://aws.amazon.com/lightsail/pricing/) $24; [Hetzner](https://www.hetzner.com/cloud/regular-performance/) lists US prices; whether the Ashburn plans can be ordered was not confirmed. Vultr advertises Mexico City according to search snippets only: not confirmed. [Oracle](https://docs.oracle.com/en-us/iaas/Content/General/Concepts/regions.htm) has Querétaro and Monterrey with a free Arm allowance, but [reclaims idle machines](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm), which a quiet app can match.

You then own the operating system, Postgres, recovery, TLS, logs and alerts.

## 3. Managed Postgres

| Provider | Postgres 18 | Point-in-time recovery | Copy for rehearsal | Encryption, connections, roles | Cost here |
|---|---|---|---|---|---|
| **Neon** | Yes, default ([policy](https://neon.com/docs/postgresql/postgres-version-policy)) | Launch: up to 7 days, **default is only 1**. Scale: up to 30 ([docs](https://neon.com/docs/introduction/restore-window)) | **Branches** (10 included) ([pricing](https://neon.com/pricing)) | TLS required ([docs](https://neon.com/docs/security/security-overview)); AES-256 at rest ([compliance](https://neon.com/docs/security/compliance), seen via search only). 112 connections at 0.25 CU; pooler in transaction mode ([docs](https://neon.com/docs/connect/connection-pooling)). See role warning below | $0.106/CU-hour, $0.35/GB, history $0.20/GB. About $21 |
| Supabase | **Not confirmed; appears not offered** ([upgrade guide](https://supabase.com/docs/guides/platform/upgrading) names 15 and 17; no announcement found) | Add-on $100 per 7 days ([pricing](https://supabase.com/pricing)) | Branches $0.01344/hour | 60 direct / 200 pooled on Micro | Pro $25 + PITR $100 |
| Railway Postgres | Yes: the official template deploys [`postgres-ssl:18`](https://railway.com/deploy/postgres) | About 4 weeks, you turn it on; restore makes a new service ([docs](https://docs.railway.com/volumes/point-in-time-recovery)) | Restore to a new service | Single node you partly manage: backups, monitoring and pooling are yours ([docs](https://docs.railway.com/databases/postgresql)). Encryption at rest: not confirmed | Usage; small |
| Render Postgres | Yes ([changelog](https://render.com/changelog/postgresql-18-is-now-available-for-render-postgres-databases)) | Hobby 3 days, Pro 7 ([docs](https://render.com/docs/postgresql-backups)) | Recovery to a new instance; no branching found | AES-256 at rest, TLS on external connections ([docs](https://render.com/docs/postgresql-creating-connecting)); 100 connections on small plans | $6 (256 MB), $19 (1 GB), $40 (2 GB) + $0.30/GB ([pricing](https://render.com/pricing)) |
| Fly Managed Postgres | Yes, on v2 clusters ([docs](https://docs.fly.io/mpg)) | 10 days on Basic and up; none on Developer ([page](https://fly.io/mpg/)) | Restore to a new cluster | Encrypted at rest and in transit; pooling except Developer. Roles: not confirmed | Basic $38 + $0.28/GB |
| Google Cloud SQL | Yes, default ([release notes](https://docs.cloud.google.com/sql/docs/postgres/release-notes), via search) | Up to 7 days (Enterprise) ([editions](https://docs.cloud.google.com/sql/docs/postgres/editions-intro)) | Clone or restore (not checked) | Not checked | `db-f1-micro` $0.0105/h ≈ $7.70, `db-g1-small` ≈ $25.55, both without SLA, us-central1 ([pricing](https://cloud.google.com/sql/pricing)). Enterprise edition only: choose it at creation, because Postgres 18 [defaults to Enterprise Plus](https://docs.cloud.google.com/sql/docs/postgres/editions-intro), which has no small machines. Mexico price not confirmed |
| AWS RDS (Mexico) | Yes, [18.7](https://docs.aws.amazon.com/AmazonRDS/latest/PostgreSQLReleaseNotes/postgresql-release-calendar.html) | [Any point in the window, into a new instance](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_PIT.html) | Restore to a new instance | [RDS Proxy available](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Concepts.RDS_Fea_Regions_DB-eng.Feature.RDS_Proxy.html), not needed by one process | `db.t4g.micro` $12.41, `db.t4g.medium` (4 GB) $49.64, gp3 $0.121/GB ([AWS price file](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonRDS/current/mx-central-1/index.json), published 2026-12-18), [20 GB minimum](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/CHAP_Storage.html) ($2.42) |
| Heroku Postgres | [18, default](https://devcenter.heroku.com/articles/heroku-postgres-version-support) | [Standard and up](https://devcenter.heroku.com/articles/heroku-postgres-data-safety-and-continuous-protection); Essential has [no rollback and no forks](https://devcenter.heroku.com/articles/heroku-postgres-plans) | Fork, Standard and up | 200 on Standard-0 | Essential $5 to $20, Standard-0 $50 (4 GB) ([pricing](https://www.heroku.com/pricing/)) |
| Lightsail database | [**16 at newest**](https://docs.aws.amazon.com/lightsail/latest/userguide/amazon-lightsail-choosing-a-database.html) | [7 days](https://docs.aws.amazon.com/lightsail/latest/userguide/amazon-lightsail-creating-a-database-from-point-in-time-backup.html) | | First encrypted plan $30 | From $15 ([pricing](https://aws.amazon.com/lightsail/pricing/)) |
| Amplify database | [**17**](https://docs.aws.amazon.com/amplify/latest/userguide/deploy-backend.md) | 7 days Pro, 14 Pro Plus | [Branch per Git branch](https://docs.aws.amazon.com/amplify/latest/userguide/deploy-backend.md), schema only | Sleeps after 5 idle minutes | In the plan |
| Netlify Database | Not confirmed | [No point-in-time recovery documented](https://docs.netlify.com/build/data-and-storage/netlify-database/backup-and-recovery/) | Preview branches [copy production data](https://docs.netlify.com/build/data-and-storage/netlify-database/) | Sleeps on Free | [Credits](https://docs.netlify.com/build/data-and-storage/netlify-database/billing-and-usage/) |

### Neon details that matter

- **Role warning:** roles made in the console, API or CLI by default are admin roles with `BYPASSRLS`, which skips row-level security. Create the app's role with SQL `CREATE ROLE` and grant only what it needs ([roles](https://neon.com/docs/manage/roles)).
- Use a **direct** connection for migrations, `pg_dump` and `CREATE INDEX CONCURRENTLY`. The pooled one does not support session settings or session advisory locks ([pooling](https://neon.com/docs/connect/connection-pooling)).
- Set the history window to 7 days yourself.
- A rehearsal branch holds real personal data. Delete it after the run.
- IP allow-list and SLA are on the Scale plan only ([pricing](https://neon.com/pricing)).
- Railway and Neon have no private network between them here: traffic crosses the public internet. Use `sslmode=verify-full`, and put both in Virginia.

### Off-site backups (all providers)

PITR lives with the same vendor. Also run a nightly `pg_dump`, encrypt it before upload, and send it to another company. [Cloudflare R2](https://developers.cloudflare.com/r2/pricing/): 10 GB free, then $0.0185/GB (new subscriptions from 2027-01-01), no egress fee. Keep dumps 35 days. Test a restore every month.

## 4. Cost by size

**Assumptions (mine, not measured).** A team is 10 people. A person makes 40 requests a working day, 200 KB each, 22 days a month.

| | Demo | 10 teams | 100 teams |
|---|---|---|---|
| People | a few | 100 | 1,000 |
| Traffic out | under 1 GB | about 18 GB | about 176 GB |
| App | may sleep | 1 instance, 1 GB, 0.1 vCPU average | 1 instance, 2 GB, 0.5 vCPU average |
| Database | free tier | smallest paid, 5 GB | about 1 CPU and 4 GB, 20 GB |

At 100 teams that is about 1.4 requests a second averaged over an 8-hour day. One instance is enough for that load; a second one is a matter of availability, and needs the in-memory limits moved to the database first.

**App plus database, per month.** Not included: domain, email (about $0 at 10 teams, maybe [$20](https://resend.com/pricing) at 100), error tracking, off-site backups, testing and preview environments, tax, support plans, your time. Totals assume one person on the account. A second person adds about $24 on Render at 10 teams (the [Pro workspace](https://render.com/docs/team-members) is $25 and covers the traffic: $47 becomes about $71); each extra developer on [Vercel](https://vercel.com/docs/pricing) adds $20.

| Stack | Demo | 10 teams | 100 teams | Arithmetic (10 teams; 100 teams) |
|---|---|---|---|---|
| One server, app and Postgres together | $0 (Oracle) or $24 | **about $29** | about $58 | $24 + ~20% backups; [$48](https://www.digitalocean.com/pricing/droplets) (4 vCPU, 8 GB) + ~20% |
| Railway + Neon | about $25 ($5 Hobby + about $20 Neon Launch), or about $5 if the database may stop after about 17 days | **about $41** | about $124 | $20 + Neon $21; app 2×$10 + 0.5×$20 + 176×$0.05 = $39, Neon 1 CU $85 |
| Render + Render Postgres | $0 | **about $47** | about $134 | $25 + $19 + $1.50 disk + 13 GB×$0.15; Pro $25 + $25 + $55 + $6 + 151 GB×$0.15 |
| Fly.io + Fly Managed Postgres | $0 to $5 (database elsewhere; on Neon Free it stops after about 17 days) | about $46 | about $305 | $6.70 + $38 + $1.40 + $0.36; $13.39 + [$282](https://docs.fly.io/mpg) (Launch, 8 GB: the smallest plan with 4 GB or more) + $5.60 + $3.52 |
| Vercel + Neon, jobs as a daemon | $0 for about [17 days a month](https://vercel.com/docs/daemons/limits) (non-commercial); a full month about $40 (Pro $20 + Neon Launch about $20) | about $41 | $105 + usage | $20 (its credit covers a 1 GiB daemon, about $8) + $21; usage over the credit not worked out |
| Cloudflare Containers + Neon | $5 | about $38 | about $129 | $17 + $21; $44 + $85 |
| AWS ECS + RDS, Mexico | credits | about $54 | about $115 (estimate) | $39 + $12.41 + $2.42 storage; $22.33 compute + $17.25 balancer + $10.95 IPv4 + ~$12 traffic and balancer units + $49.64 database (`db.t4g.medium`) + $2.42 storage. A 0.5 vCPU average fills a 0.5 vCPU task: a 1 vCPU / 2 GB task ($37.84) makes it about $130 |
| Cloud Run + Cloud SQL, Mexico | about $0 scaled to zero, database extra | about $91 + storage | about $120 + storage and traffic | $47 + $18 balancer + $26 (`db-g1-small`, no SLA, us-central1 rate); $53 + $18 + ~$49 |
| Heroku | $12, no recovery | $100 | $300 | Standard-2X $50 + Standard-0 $50; [Performance-M](https://www.heroku.com/pricing/) $250 (2.5 GB) + Standard-0 $50 |

Unit prices: [Railway](https://docs.railway.com/reference/pricing/plans) ($10/GB RAM, $20/vCPU, $0.05/GB out), [Neon](https://neon.com/pricing) ($0.106 per CU-hour, $0.35/GB), [Render](https://render.com/pricing) (5 GB out included on Hobby, 25 on Pro), [Fly.io](https://docs.fly.io/about/pricing), AWS Mexico price files for [Fargate](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonECS/current/mx-central-1/index.json), [load balancer](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AWSELB/current/mx-central-1/index.json) and [IPv4](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonVPC/current/mx-central-1/index.json), [Cloud Run](https://cloud.google.com/run/pricing), [Cloud load balancing](https://cloud.google.com/load-balancing/pricing) (needed for a custom domain in Mexico, because [domain mapping](https://docs.cloud.google.com/run/docs/mapping-custom-domains) is not offered there), [Cloud SQL](https://cloud.google.com/sql/pricing), [RDS](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonRDS/current/mx-central-1/index.json).

**Several products change the sum.** A SaaS maker makes more than one. One server can hold several small apps for the same $29, sharing one failure; the managed stacks add most of their cost again for each product.

**What is free, and for how long.** [AWS](https://aws.amazon.com/free/): $100 to $200 of credits, Free plan closes after 6 months or when the credits run out, whichever is first, and its [terms](https://aws.amazon.com/free/terms/) say it is for evaluation and not for sensitive data. [Vercel Hobby](https://vercel.com/legal/terms): non-commercial. [Netlify Free](https://www.netlify.com/platform/): commercial allowed, but this app does not fit. [Render free](https://render.com/docs/free): sleeps; database gone after 30 days. [Neon Free](https://neon.com/pricing): 1 GB, 6 hours of history and 100 CU-hours a month (about 400 h at 0.25 CU, so not enough for this app awake all month). Heroku: nothing free.

## 5. Terraform and OpenTofu

**What it would give the framework:** environments described in files that go through review like code; a `plan` that shows what will change before it does; the same recipe for the next product; one place that says what exists.

**What it costs:** another tool and its upgrades; a state file that [holds secrets](https://developer.hashicorp.com/terraform/language/state/sensitive-data); a lock and a home for that state; and one command (`destroy`) that the guard hook must block.

| | Terraform | OpenTofu |
|---|---|---|
| Licence | [BUSL 1.1](https://raw.githubusercontent.com/hashicorp/terraform/main/LICENSE) (production use allowed, not for competing hosted offers) | [MPL-2.0](https://github.com/opentofu/opentofu) |
| Current | [1.17.3](https://github.com/hashicorp/terraform/releases) (2026-12-02) | [1.13.14](https://github.com/opentofu/opentofu/releases) (2026-12-28) |
| Secrets in state | [Ephemeral and write-only values](https://developer.hashicorp.com/terraform/language/state/sensitive-data) | Those, plus [state encryption](https://opentofu.org/docs/language/state/encryption/) |

Providers (Terraform registry; the OpenTofu registry was not checked):

| Target | Provider, latest release | State of it |
|---|---|---|
| AWS | [hashicorp/aws 6.75.0](https://registry.terraform.io/v1/providers/hashicorp/aws), 2026-12-03 | Official |
| Google | [hashicorp/google 8.12.0](https://registry.terraform.io/v1/providers/hashicorp/google), 2026-11-17 | Official |
| Cloudflare | [5.30.0](https://registry.terraform.io/v1/providers/cloudflare/cloudflare), 2026-12-05 | Vendor |
| Vercel | [5.34.0](https://registry.terraform.io/v1/providers/vercel/vercel), 2026-12-23 | Vendor |
| Render | [1.9.2](https://registry.terraform.io/v1/providers/render-oss/render), 2026-12-07 | Vendor |
| Heroku | [5.4.2](https://registry.terraform.io/v1/providers/heroku/heroku), 2026-10-22 | Vendor |
| Hetzner | [1.72.0](https://registry.terraform.io/v1/providers/hetznercloud/hcloud), 2026-12-17 | Vendor |
| Supabase | [1.13.0](https://registry.terraform.io/v1/providers/supabase/supabase), 2026-12-21 | Vendor |
| Netlify | [0.4.4](https://registry.terraform.io/v1/providers/netlify/netlify), 2026-06-18 | Vendor, still 0.x |
| Neon | [0.19.0-beta.5](https://registry.terraform.io/v1/providers/neondatabase/neon), 2026-12-03 | Vendor, [beta](https://neon.com/docs/reference/terraform) |
| Railway | [community 0.6.3](https://registry.terraform.io/v1/providers/terraform-community-providers/railway), 2026-10-19 | **Community only** |
| Fly.io | [0.0.23](https://registry.terraform.io/v1/providers/fly-apps/fly), 2023 | [**Archived**](https://github.com/fly-apps/terraform-provider-fly) |

**Where the state would live:** not on one disk, because several agents and machines would diverge. [S3 with a lock file](https://developer.hashicorp.com/terraform/language/backend/s3), [Cloudflare R2](https://developers.cloudflare.com/terraform/advanced-topics/remote-backend/) the same way (R2 locking with OpenTofu not confirmed), or [HCP Terraform Free](https://developer.hashicorp.com/terraform/cloud-docs/overview) (500 resources, 1 run at a time).

**When the host's own file is enough** (my view): one app, one database, a domain. Use [`render.yaml`](https://render.com/docs/infrastructure-as-code), [`fly.toml`](https://docs.fly.io/reference/configuration), Kamal's [`deploy.yml`](https://kamal-deploy.org/docs/configuration/overview/), Cloud Run's [service YAML](https://docs.cloud.google.com/run/docs/reference/yaml/v1) or [`vercel.json`](https://vercel.com/docs/project-configuration/vercel-json), plus a short list of the manual steps. Railway's `railway.json` / `railway.toml` [stop working on 2027-01-01](https://docs.railway.com/config-as-code); the replacement is [`.railway/railway.ts`](https://docs.railway.com/infrastructure-as-code). Heroku's [`app.json`](https://devcenter.heroku.com/articles/app-json-schema) applies only when an app is created. OpenTofu starts to pay off with several resources across vendors, which is the AWS case (network, balancer, roles, certificate, database).

## 6. What the framework would support

The order of a deploy stays as it is today: checks, build, testing, backup, rehearsal on a copy, expand-only migration, release, health, smoke, swap back on failure. Only the edges change, and they split in **two small interfaces**, because the app and the database are chosen apart:

```ts
interface AppTarget {
  publish(sha): ImageRef            // build, or push to the registry the host reads
  release(image): ReleaseId         // the old one serves until the new one is healthy
  rollback(to: ReleaseId): void
  running(): { release, sha } | null
  url(): string                     // health and smoke run here; /api/health reports the sha
  secretNames(): string[]           // names only: refuse a deploy that misses one
  preview?: { up(sha): { url }, down(url) }
}

interface DatabaseTarget {
  backup(): Backup                  // dump or provider snapshot, with row counts
  copy(backup): { url, drop() }     // where the migration is rehearsed
  directUrlName(): string           // the secret that names the unpooled connection
}
```

The shared part keeps the lock, the history, the rehearsal checks (row counts equal, second run does nothing, new and old app healthy on the copy) and the expand-only rule.

### How hard each host is to fit (my estimate)

| Host | Effort | What the adapter has to do |
|---|---|---|
| Docker on this machine | Done | Today's code |
| Docker on a server (VPS, Lightsail instance) | Small to medium | Remote Docker or a registry; TLS proxy; replace the loopback port checks with URL checks; backups off the server |
| Render, Railway, Fly.io | Medium | Push the image, call the CLI or API, wait for health on the public URL; a database adapter that dumps over the network |
| Heroku | Medium | Container registry and release phase; container rollback to confirm |
| Kamal on a server | Medium | Replaces our swap and rollback; keep backup and rehearsal |
| Cloud Run | Medium to large | Registry, migration job, load balancer, roles; release without traffic, smoke, then shift |
| ECS Fargate + RDS | Large | Network, balancer, roles, certificate; backup and rehearsal must run where they can reach the database |
| Vercel, Cloudflare | Large | Split the jobs out; the host builds its own way; on Vercel, move the in-memory limits to the database |
| Netlify, Amplify | Not without redesign | Jobs and the export would have to change |

### What an agent team needs from any host

- A command line or API that works with a scoped token and no browser.
- Logs an agent can read, and a health URL that reports the commit.
- A preview URL per pull request, for the QA agent. Each needs its own `BETTER_AUTH_URL` and `APP_URL`, or the host gate refuses it.
- **Guard rules before the token exists**: the hook that protects production today must also block the provider's delete and destroy commands.
- A spend limit or alert, set by the owner.
- Secrets set in the host by the owner; agents refer to them by name.
- Previews and rehearsals never filled with real customer data without a decision.

## 7. Options to discuss

These are ways to go, not a decision.

| | A. Server of your own | B. Managed container from an image | C. Large cloud in Mexico |
|---|---|---|---|
| Examples | VPS, Lightsail or EC2 with Docker | B1 Railway + Neon; B2 Render; B3 Fly.io | AWS ECS + RDS; Cloud Run + Cloud SQL |
| 10 / 100 teams | $29 / $58 | $41 to $47 / $124 to $305 | $52 to $91 / $112 to $120, plus storage |
| Work to support | Least | One adapter shape for all three | Most; OpenTofu makes sense here |
| You give up | Sleep: you patch, back up and recover | A Mexico region; some lock-in to the host's config | Simplicity |
| Good when | Many small products or demos; lowest cost | First paying customers without being an operator | A client requires data in Mexico, or their own cloud account |

**A suggested order to build them** (my view): A and B first, as the two adapters, because they share nothing with each other and so prove that the interface is real. C when a customer asks for it.

Inside B: **B1** has previews, Postgres 18 with 7-day recovery and one-command copies for rehearsal, but two vendors talking over the public internet. **B2** is one vendor and one file, with 3 to 7 days of recovery and no database branching. **B3** is cheapest for the app, with the dearest managed database and no maintained Terraform provider.

## 8. Email sending

| Service | Free | Paid start | Bounce webhooks | Note |
|---|---|---|---|---|
| **Resend** | 3,000/month, **100/day**, 3 domains, 1 webhook, 30-day logs ([pricing](https://resend.com/pricing)) | $20 for 50,000 | `email.bounced`, `email.complained` ([events](https://resend.com/docs/webhooks/event-types)) | Verify webhook signatures (method not re-checked) |
| Postmark | 100/month, no overage ([pricing](https://postmarkapp.com/pricing)) | $15 for 10,000 | Yes | Free tier only for testing |
| Amazon SES | Only general AWS new-account credits | $0.10 per 1,000 ([pricing](https://aws.amazon.com/ses/pricing/)) | Through AWS services (not checked) | Cheapest; more set-up |
| Mailgun | 3,000/month, 100/day, 1 domain, 1-day logs ([pricing](https://www.mailgun.com/pricing/)) | $15 for 10,000 | Yes | |

Domain set-up:

- Add the SPF and DKIM records the provider shows, ideally on a sending subdomain (my advice).
- Add DMARC: TXT at `_dmarc.<domain>`, start with `v=DMARC1; p=none; rua=mailto:...`, tighten after reports are clean ([Resend DMARC](https://resend.com/docs/dashboard/domains/dmarc)).
- Gmail's [rules](https://support.google.com/a/answer/81126): all senders need SPF or DKIM, TLS and a spam rate under 0.3%; above 5,000 a day also SPF, DKIM, DMARC and one-click unsubscribe for marketing mail.
- On a bounce or complaint, stop sending to that address.

## 9. Errors and uptime

| Tool | Free | Paid | Privacy |
|---|---|---|---|
| **Sentry** | 1 user, 5,000 errors, 30 days, 1 uptime monitor ([pricing](https://sentry.io/pricing/)) | $26–29 | US or EU storage, chosen when the organisation is created ([docs](https://docs.sentry.io/organization/data-storage-location/)) |
| GlitchTip | 1,000 events ([pricing](https://glitchtip.com/pricing)) | $15 for 100,000 | US or EU; works with Sentry SDKs; easy to switch to |
| **UptimeRobot** | 50 monitors every 5 minutes, "personal and commercial" ([pricing](https://uptimerobot.com/pricing/)) | from $9 | Send it only a health URL with no personal data |
| Better Stack | 10 monitors, 100,000 exceptions ([pricing](https://betterstack.com/pricing)) | | Free tier is presented as for personal projects |

Turn off sending of personal data in the error SDK, and scrub emails, cookies and request bodies.

## 10. If option B1 (Railway + Neon) were picked

| Item | Start | Notes |
|---|---|---|
| Railway Pro | $20 | Includes [$20 of usage](https://docs.railway.com/reference/pricing/plans): the app takes about $13, so even one always-on testing copy goes over it |
| Neon Launch | about $21 | 0.25 CU × 730 h × $0.106 = $19.35, plus $1.75 storage (5 GB), plus history at $0.20/GB. A timer that queries more often than every 5 minutes keeps it awake, so this assumes always on |
| Resend, Sentry, UptimeRobot, R2 | $0 | Within free limits |
| **Total** | **about $41** | Plus history, the domain (price not checked) and tax |

In its favor: the app runs as the Docker image you already have, the timer keeps running, Neon gives Postgres 18, 7-day PITR and one-command copies for rehearsal, and there is no server to patch.

Limits to accept: no Mexico region, 7 days of PITR (the nightly dumps cover older), 120-hour rollback window on Railway (expand-only migrations keep an older image working), single app instance.

Deploys: keep your own script as the only way to production. Backup → Neon branch → rehearse → migrate over the direct connection → release the image → health check. Do not let a push auto-deploy around it. Railway also has a [pre-deploy command](https://docs.railway.com/deployments/pre-deploy-command) that stops the release on failure.

### Steps only the account owner can do, in order

1. Decide the legal seller (person or company), country, and whether you sell to the EU or California. This drives the legal pages.
2. Buy the domain. Turn on two-factor login at the registrar.
3. Create a dedicated owner email, with two-factor login, and save recovery codes offline.
4. Source host account (the repository): two-factor login, secret scanning on.
5. Railway account, Pro plan, **add card**, set a spend limit or alert, choose US East.
6. Neon account, Launch plan, **add card**, project in US East with Postgres 18, history window 7 days.
7. Cloudflare account, R2 bucket (card may be required), a token that can only write backups.
8. Resend account, add the domain, publish the DNS records, set the bounce webhook.
9. Sentry (choose EU or US once) and UptimeRobot accounts.
10. Accept each data processing agreement and record the date: [Railway](https://railway.com/legal/dpa), Neon (covered by Databricks terms, [FAQ](https://neon.com/faqs/neon-dpa-gdpr-compliance)), [Resend](https://resend.com/legal/dpa), Sentry, Cloudflare.
11. Put production secrets in the hosts yourself. Keep a copy of the encryption and backup keys somewhere else.
12. Payment processor and tax invoicing: out of scope here, needed before charging.

A sturdier variant, about $62 plus history storage: the same with **Neon Scale** (0.25 CU × 730 h × $0.222 = about $41), which adds 30-day point-in-time recovery, an SLA, an IP allow-list and a SOC 2 plan ([pricing](https://neon.com/pricing)).

## 11. Questions for the owner

| Question | What the answer changes |
|---|---|
| 1. Real paying customers soon, or demos first? | Demos: free tiers that sleep are fine. Customers: paid plans only, and recovery matters |
| 2. Must data or servers be in Mexico? | Yes: option C, or a server in Mexico. No: option B in Virginia |
| 3. Are you willing to look after a server and its database? | Yes: A is cheapest. No: B or C |
| 4. How many products, and what monthly limit for each? | Many small ones favor one server; a few serious ones favor B |
| 5. Do clients bring their own cloud account? | Yes: AWS or Google matter, and so does OpenTofu |
| 6. Is AWS wanted for its own sake (credits, knowing it, clients)? | Yes: ECS + RDS, not Amplify |
| 7. Do testing and previews stay on the Mac, or move to the host? | Hosted ones add cost, and decide what data previews get |
| 8. Do deploys keep running from your Mac, or from CI? | From CI: the lock, the history and the production secrets have to move |
| 9. Is a short restart on each deploy acceptable, and one instance? | No: limits and export slots move to the database, and jobs must run on two instances |

## 12. Not confirmed

- Latency from Mexico City or Central America to Virginia, Ohio, Dallas or Querétaro: not measured from a customer's place. One measurement from the owner's machine, TCP connect medians: us-east-1 73 ms, us-east-2 84, ca-central-1 96, mx-central-1 109, us-west-1 143, us-west-2 153, sa-east-1 157 (one place, one time, 5-7 samples; not a customer's view). Closer on a map does not prove faster.
- Supabase hosted Postgres 18; Netlify Database's Postgres version.
- Whether Hetzner US servers can be ordered now; Vultr, Google and Azure server prices in Mexico.
- Heroku container rollback; Cloudflare container rollback and health checks; Vercel deploying a prebuilt image.
- Railway Hobby for commercial use: no rule found either way. Pro is assumed.
- The usage figures behind the costs are estimates. Check the first real bill.
