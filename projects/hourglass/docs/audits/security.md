# Security audit (CLK-60, 2026-12-06)

The architect audited `origin/dev` at `db38758`, with a black-box pass against the testing environment (:3100, build
`e3083a6`) and a throwaway preview. This audit changes no application code. Every sev 1 or 2 finding has a complaint in
the PM's inbox, and each finding names its fix ticket. A ticket marked "pending" gets its ID when the PM triages the
named complaint.

**Result: 0 sev 1 · 4 sev 2 · 7 sev 3.**

Severity scale for this report (TEAM.md, applied to security):
- **sev 1**: someone can read or change another tenant's data, take over an account, or lose data, today.
- **sev 2**: an anonymous or low-privilege attacker can break a feature for others (lockout, denial of service), or
  the app lacks a standard protection that a realistic attack needs (clickjacking).
- **sev 3**: hardening, or defense in depth with no exploit path today.

## Findings

| # | sev | finding | fix ticket |
|---|---|---|---|
| S1 | 2 | Login limiter counts successes and lets anyone lock a user out | [CLK-47](https://ronaldris.atlassian.net/browse/CLOCK-50), PR #84 |
| S2 | 3 | Invite tokens are stored in plaintext and shown again on the team page | [CLK-48](https://ronaldris.atlassian.net/browse/CLOCK-51) |
| S3 | 3 | Sign-up reveals whether an email is registered | [CLK-48](https://ronaldris.atlassian.net/browse/CLOCK-51) |
| S4 | 2 | Login keeps an attacker-sized email (up to about 1 MB) in memory for 15 minutes per request | pending: `20261206-153400-architect-login-limiter-unbounded-key.md` (proposed: fold into CLK-47) |
| S5 | 2 | No environment has a trusted client IP, so one client can block every sign-up and spray logins with no per-IP cap | pending: `20261206-153401-architect-no-trusted-client-ip.md` |
| S6 | 2 | No security headers: no CSP, no frame-ancestors (clickjacking), and `X-Powered-By` is sent | pending: `20261206-153402-architect-security-headers-csp.md` |
| S7 | 3 | The app connects to Postgres as the bootstrap superuser, with no row-level security | pending: `20261206-153403-architect-app-db-least-privilege.md` |
| S8 | 3 | Authenticated writes have no rate limits or quotas | pending: `20261206-153404-architect-authenticated-write-quotas.md` |
| S9 | 3 | Nothing checks that every server action authenticates | pending: `20261206-153405-architect-server-action-auth-enforcer.md` |
| S10 | 3 | Email addresses are never verified, but invites and identity trust them | pending: `20261206-153406-architect-email-verification.md` |
| S11 | 3 | No session management: no password change or reset, no "log out everywhere" | pending: `20261206-153407-architect-session-management.md` |

### S1. Login limiter counts successes and lets anyone lock a user out (sev 2, CLK-47)
- **Where:** `src/server/rate-limit.ts:57-71` (`createLoginGuard`), `src/app/(auth)/actions.ts:46` (called before sign-in).
- **Evidence:** `checkLogin` runs before `signInEmail` and counts every attempt. With no trusted IP (S5), the only key
  is `*|<email>` with a limit of 10 per 15 minutes (`rate-limit.ts:66`). Ten wrong passwords from anywhere lock the
  victim out, and ten correct logins lock out the account's own owner. QA hit this (see the CLK-47 log).
- **Status:** CLK-47, PR #84.
- **Fix:** failure-only counting (a success writes nothing to the limiter, in memory or in Postgres), at most 32 logins in flight per process, a progressive delay in memory, and a per-account ceiling of 100 per 24 h then 1 per 15 min in Postgres (at most 196 guesses a day, survives restarts); input validated with better-auth's z.email check before any state. The per-IP cap moved to CLK-83, and the lockout residual to CLK-99 and CLK-88.

### S2. Invite tokens are stored in plaintext and shown again on the team page (sev 3, CLK-48)
- **Where:** `src/db/schema/workspaces.ts:42` (`token text unique`), `src/server/members.ts:57-62` (stored as is),
  `src/server/members.ts:39` (`listInvites` returns it), `src/app/(app)/team/page.tsx:74` (rendered to every owner and
  admin on each visit), lookups at `src/server/members.ts:124` and `:135`.
- **Evidence:** anyone who can read the database (a backup, a restricted MCP session, a support query) gets working
  invite links. Each manager sees every open link for as long as the invite lives (7 days, `members.ts:16`).
- **Fix:** CLK-48. **Note for its builder:** the AC phrase "the plain token exists only in the link shown once" also
  means removing the token from `listInvites` and the team page's pending list (show email, role, expiry and Revoke
  only). The token's strength is fine: 192 random bits (`members.ts:57`), single use under `FOR UPDATE`
  (`members.ts:136`), and revocation is scoped to the workspace (`members.ts:72`).

### S3. Sign-up reveals whether an email is registered (sev 3, CLK-48)
- **Where:** `src/app/(auth)/actions.ts:34` against `:37`. Cause: better-auth 1.7.29 returns a generic duplicate
  response only when `requireEmailVerification` is set or `autoSignIn` is false
  (`node_modules/better-auth/dist/api/routes/sign-up.mjs:155`). We run `autoSignIn: true` (`src/server/auth.ts:29`),
  so a duplicate throws (`sign-up.mjs:210`).
- **Evidence:** a new email redirects to `/tracker`. A registered one stays on the form with "If you already have one,
  log in instead". One request per email tells them apart. Login itself is safe: better-auth hashes a dummy password
  for unknown users (`sign-in.mjs:323`, `:330`), and the error is the same (`actions.ts:15`).
- **Fix:** CLK-48.

### S4. Login keeps an attacker-sized email in memory for 15 minutes per request (sev 2)
- **Where:** `src/app/(auth)/actions.ts:41-46` (no length or format check before `checkLogin`),
  `src/server/rate-limit.ts:46-47` (the email becomes the Map key), `src/server/rate-limit.ts:26` (at more than 10,000
  live keys, every hit scans the whole Map).
- **Evidence (planted proof on a throwaway preview, `preview_*` DB, :3399):** I posted the login form 11 times with
  the same 900 KB email. Attempts 1-10 answered "Invalid email or password". Attempt 11 answered "Too many login
  attempts", so the 900 KB string was stored as a limiter key, where it stays for the 15-minute window. Next's 1 MB
  server-action body limit is the only cap. About 1,100 such requests in 15 minutes (roughly one per second) hold
  1 GB or more in the production process, and every request with a new email also runs a full password hash. No
  login is needed, and S5 means no per-IP cap applies. Rerun it with `docs/audits/security-proofs/login-key.mjs` (usage in its header; throwaway preview only).
- **Fix (proposed: fold into CLK-47, which rewrites this module):** validate the email (format and at most 254
  characters, as `signUp` already does at `actions.ts:27`) and cap the password at 128 before `checkLogin`. Key the
  limiter on a fixed-size digest of the normalized email. Replace the O(n) sweep with expiry that costs O(1) per hit.
  Unit test: a 1 MB email is rejected before it reaches the limiter.

### S5. No environment has a trusted client IP (sev 2)
- **Where:** `src/server/request.ts:11-23` (correctly returns null unless `TRUSTED_PROXY_HOPS` is set),
  `src/server/rate-limit.ts:83-89` (sign-up falls back to one global bucket), `infra/docker-compose.yml:51-63` (the
  app containers are reached directly, with no reverse proxy in front).
- **Evidence:** `TRUSTED_PROXY_HOPS` is unset in `.env.development`, `.env.testing` and `.env.production` (checked as
  set or unset only; nothing was printed). So:
  - every visitor shares the single global sign-up bucket of 300 per hour. One anonymous client that sends 300
    sign-ups blocks every real new customer for an hour, and leaves 300 junk accounts and workspaces behind.
  - login has no per-IP key, so password spraying (one guess against many emails) is unlimited, and CLK-47's planned
    per-IP cap has nothing to key on.
  The code refuses to trust a forgeable `X-Forwarded-For`, which is right. What's missing is the deployment piece.
- **Fix:** put a reverse proxy (for example Caddy) in front of `app-test` and `app-prod`. It overwrites
  `X-Forwarded-For` and terminates TLS once the app is exposed. Set `TRUSTED_PROXY_HOPS=1` in those env files, and
  bind the app ports to the proxy only. Integration test: a forged XFF through the proxy doesn't change the key.
  Touches `infra/` (risk: high, needs a plan).

### S6. No security headers (sev 2)
- **Where:** `next.config.ts:16-29` (no `headers()`, no `poweredByHeader: false`). Inline scripts:
  `src/app/layout.tsx:15` (`themeInitScript`, `src/lib/theme.ts:18`), and the per-page `self.__next_f.push(...)`
  flight-data scripts that Next inlines itself. `/login` on testing serves 4 inline `<script>` tags.
- **Evidence (testing, `curl -D - http://localhost:3100/login`):** the response has `X-Powered-By: Next.js` and no
  `Content-Security-Policy`, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy` or `Permissions-Policy`.
  Any site can frame the app. A framed team page (`/team`) can trick an admin into clicking "Remove" or a role
  change. Without a CSP, any future XSS runs unrestricted. Invite links carry their token in the path
  (`/invite/<token>`), and no `Referrer-Policy` pins how it is sent on.
- **Fix, in two steps (one ticket each):**
  1. **Non-script headers (closes the clickjacking).** Add `headers()` in `next.config.ts` for all routes:
     `Content-Security-Policy: frame-ancestors 'none'` (on its own, with no script directives) plus
     `X-Frame-Options: DENY` for older browsers, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`
     (`strict-origin` at least), and a restrictive `Permissions-Policy`. Set `poweredByHeader: false`. Send HSTS only
     when the app is served over TLS. E2E: assert the headers on `/login`, `/tracker` and `/invite/<token>`, and that
     `X-Powered-By` is absent. This step can't break rendering.
  2. **Script CSP with a per-request nonce (the target).** In `src/proxy.ts`, generate a nonce for each request and
     set `Content-Security-Policy: default-src 'self'; script-src 'self' 'nonce-<n>' 'strict-dynamic';
     object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`. Pass the nonce on the request
     headers so Next applies it to its own inline scripts, and read it in `layout.tsx` for `themeInitScript`. A
     sha256 hash of `themeInitScript` alone is **not** enough: Next's flight scripts change per page and per request,
     so a hash-only `script-src` breaks hydration. A nonce makes every page dynamically rendered, which costs nothing
     here because every app page already reads the session. `'unsafe-inline'` in `script-src` is acceptable only as a
     documented interim between the two steps, never as the end state. E2E: the main flows (sign-up, login, timer,
     team) hydrate and the browser reports no CSP violations, and an injected inline `<script>` without the nonce is
     blocked.

### S7. The app connects to Postgres as the bootstrap superuser, with no row-level security (sev 3)
- **Where:** `infra/docker-compose.yml:53` and `:60` (the app containers load the whole `.env.<env>`, including
  `POSTGRES_PASSWORD`), `src/db/client.ts:19` (one pool on `DATABASE_URL`).
- **Evidence:** in all three env files, `DATABASE_URL`'s user is `POSTGRES_USER` (compared in a shell, values not
  printed). On db-test, that role has `rolsuper = true`, `rolcreaterole`, `rolcreatedb`, and 0 tables in `public` have
  RLS (`pg_roles` and `pg_class` query). Tenant isolation rests entirely on the app's `workspace_id` filters, which
  hold today (see "Tenant isolation"). But a single SQL injection or a missed filter would mean the whole cluster
  (superuser can `COPY ... PROGRAM`), not one table.
- **Fix:** a dedicated `hourglass_app` role with DML on the app tables only, used by the running app. Migrations and
  deploys keep the owner role. Pass the app only the variables it needs, not the whole env file. RLS on
  `workspace_id` is a later, separate decision (needs a per-request `SET LOCAL`). Touches `infra/` and the deploy
  pipeline (risk: high).

### S8. Authenticated writes have no rate limits or quotas (sev 3)
- **Where:** `src/server/tags.ts:86` (any member, no role check by design), `src/server/members.ts:45` (invites),
  `src/app/(app)/actions.ts:33` with `src/server/account.ts:32` (any signed-in user creates workspaces),
  `src/server/clients.ts:51`, `src/server/projects.ts:119`, `src/server/time-entries.ts:179`.
- **Evidence:** only login and sign-up are limited (`rate-limit.ts:92-93`). A member can script thousands of tags into
  a shared workspace, which fills every teammate's picker, and any account can create unlimited workspaces.
- **Fix:** per-user write limits on the create actions, and per-workspace caps (for example 5,000 tags or projects,
  100 open invites), each answering a typed error. This lands best after S4/CLK-47 has made the limiter sound.

### S9. Nothing checks that every server action authenticates (sev 3)
- **Where:** the `"use server"` files: `src/app/(app)/actions.ts`, `src/app/(app)/{clients,projects,tags}/actions.ts`,
  `src/app/(app)/tracker/actions.ts`, `src/app/(app)/tracker/entry-list-actions.ts`, `src/app/(auth)/actions.ts`.
  Deferred here from the architecture audit's A9 (`docs/audits/architecture.md:243`).
- **Evidence:** the 7 files export 31 actions. All 28 non-public ones start from `getContext()` or `getSession()`,
  directly or through a `src/server` function that calls it. The other 3 (`signUp`, `logIn`, `logOut`) are public by
  design. Only review
  keeps it that way. The per-module IDOR tests do guard the `workspace_id` filters: removing the filter from tags'
  `scoped()` or from time entries' `accessible()` makes `tags.test.ts` and `time-entries.test.ts` fail (planted proof,
  throwaway `ci_*` DBs; plants reverted). But no test covers an action that forgets to authenticate.
- **Fix:** a unit test that walks every `"use server"` file and fails when an exported function doesn't call
  `getContext`/`getSession` (or a `src/server` function known to). Public actions go in an allowlist with reasons.
  Register it in the CLAUDE.md enforcers table. Pairs with CLK-49 (input parsing).

### S10. Email addresses are never verified (sev 3)
- **Where:** `src/server/auth.ts:29` (no `requireEmailVerification`), `src/server/members.ts:139` (accepting an invite
  checks only that the session's email matches the invite's).
- **Evidence:** anyone can register an address they don't own. That blocks the real owner from signing up, and since
  S3 tells the owner nothing, they can't tell why. Anyone who gets hold of an invite link can register the invited
  address and join. The token is the only real secret here.
- **Fix:** email verification (needs an email provider, so it starts with a human-required ask). Once it exists,
  require a verified email to accept an invite, and set `requireEmailVerification`, which also gives the generic
  duplicate response that S3 needs.

### S11. No session management (sev 3)
- **Where:** `src/server/auth.ts:33-35` (30-day sessions, renewed daily). There is no password change, password reset
  or session list anywhere in `src/app`.
- **Evidence:** a user who suspects a stolen session or password can't change the password or end other sessions.
  Logging out ends only the current session (`src/app/(auth)/actions.ts:60-67`). A forgotten password has no
  recovery.
- **Fix:** password change (it revokes other sessions, which better-auth supports with `revokeOtherSessions`), a
  "log out other devices" action, and password reset once email exists (S10).

## Coverage

### OWASP Top 10 (2021) over every server action and the auth module
| category | result |
|---|---|
| A01 Broken access control | Tenant isolation holds (below). Role rules are enforced on the server (`roles.ts:25-31`, catalog writes `catalog-common.ts:25`). Missing enforcer: S9. Clickjacking: S6. |
| A02 Cryptographic failures | Plaintext invite tokens: S2. Passwords: better-auth scrypt. `BETTER_AUTH_SECRET` is 64 characters and different in each env (compared by hash, not printed). Cookies are `httpOnly`, `SameSite=Lax`, and become `Secure` automatically under https (`auth.ts:41-43`). Every env is local http today. |
| A03 Injection | None found. All app queries are Drizzle with bound parameters. `LIKE` input is escaped (`lib/names.ts:26`). `sql.unsafe` appears only in `scripts/` with generated database names. React escapes output, and the one `dangerouslySetInnerHTML` is a static constant (`layout.tsx:15`). Unbounded input is tracked by CLK-49. One new instance: S4. |
| A04 Insecure design | Shared global sign-up bucket: S5. Unverified email: S10. No write quotas: S8. |
| A05 Security misconfiguration | Headers: S6. Superuser DB role: S7. `/api/health` shows env name and build SHA (accepted, below). |
| A06 Vulnerable components | `pnpm audit --prod`: no known vulnerabilities (Next 16.5.0, better-auth 1.7.29, drizzle-orm 0.45). The routine sprint check is CLK-59. |
| A07 Identification and authentication failures | Lockout: S1. Enumeration: S3. Memory DoS: S4. Sessions: S11. Login timing is equalized by better-auth. The `?next=` redirect is hardened against open redirects (`request.ts:36-63`, unit tested). |
| A08 Software and data integrity | `restoreEntry` takes only the server-issued undo token and re-inserts the tombstone's row, `createdAt` included (`time-entries.ts:499`), so no client-sent field reaches the insert (`entry-undo.test.ts`: forged id, other user, replay, expiry). Deploys pin a SHA, and the image runs as a non-root user (`Dockerfile:24-26`). |
| A09 Logging and monitoring failures | Production writes no error or auth-event logs. Covered by CLK-71 (architecture audit A4). That ticket should log failed logins and limiter trips without the email in clear text. |
| A10 SSRF | No server code fetches a user-supplied URL. |

### Tenant isolation
- **Every query is scoped:** I read every query in `src/server/{time-entries,entry-history,clients,projects,tags,members,workspaces,account}.ts`.
  Each filters on `ctx.workspace.id` taken from the session (`context.ts:35-41`), or on the session's own user id. Cross-workspace
  references are refused: a project's client is checked (`projects.ts:96-105`) and backed by a composite FK, a
  restore lands only in the caller's workspace for one of its members (`time-entries.ts:324-332`, `:360`), and the
  active workspace switch checks membership (`account.ts:25-26`, `workspaces.ts:26-33`).
- **IDOR tests exist per module:** `tests/integration/{tags,clients-projects,time-entries,team}.test.ts`, each with a
  "workspace isolation (IDOR)" block. **Planted proof:** removing the workspace filter from `tags.ts:69` made
  `tags.test.ts` fail ("renameTag ... hijacked"), and removing it from `time-entries.ts:71` made `time-entries.test.ts`
  fail ("users of workspace B can't list, update, delete or restore workspace A's entries"). Both ran on throwaway
  `ci_*` databases, both plants were reverted, and the tree was checked clean.
- **Gap:** S9 (an action that forgets to authenticate) and S7 (no database backstop).

### Secrets
- Env files are gitignored. Only `.env.example` is tracked, and git history shows no committed secret value. The
  image copies no env file (`Dockerfile:4`, `.dockerignore`).
- CI and deploy logs: 0 files under `.ai-setup/runs/` contain a DB URL with a password (pattern scan, file names only).
  Logs go through `maskSecrets` (`scripts/lib/env.ts`).
- Error pages: a production build answers server-action errors with a digest only, and `/api/auth/*` isn't mounted
  (both probed on testing: 307 to `/login`).
- Exposure: the app container receives the whole env file, including the DB superuser password (S7).

### Rate limits
S1, S4, S5 and S8. The `e2e` sign-up profile can't start outside throwaway servers (`lib/rate-limit-profile.ts:13-23`,
enforced at boot in `instrumentation.ts`). That check is good. The limiter lives in memory, so a deploy or restart
resets it. That's fine with one instance (architecture audit, "Accepted for now").

### Security headers and CSP
S6.

### Invite tokens
S2 and S10. Already good: 192-bit tokens, 7-day expiry, single use under a row lock, bound to the invited email,
scoped revocation, and an invite page that shows only the workspace name and role.

### CSRF
Server actions check `Origin` against `Host` (Next.js built-in), and cookies are `SameSite=Lax`. A request without an
`Origin` header is allowed with a warning (seen in the preview log), but browsers always send `Origin` on a
cross-site POST. No finding.

## Accepted (no ticket)
- **`/api/health` shows `env` and the build SHA** (`src/app/api/health/route.ts:6-10`). `pnpm pipeline status` and the
  deploy smoke read the SHA, and a commit hash of a private repo gives an attacker little. Revisit if the repo goes
  public.
- **Admins hold every team power except over the owner** (`roles.ts:25-31`): they can mint, demote and remove other
  admins. This is a product choice. Revisit with audit logging. Changed by CLK-190: only the owner now demotes or removes admins (`docs/security.md`).
- **Invites outlive the admin who sent them.** Removing or demoting an admin leaves their open invites valid. Owners
  see every open invite and can revoke it.

## Method
- Code pass: every `"use server"` file, all of `src/server/`, `src/proxy.ts`, `next.config.ts`, `src/db/schema/`,
  `infra/docker-compose.yml`, `Dockerfile`, and the better-auth 1.7.29 sign-in and sign-up routes in `node_modules`.
- Black-box pass on testing (:3100): response headers, `/api/health`, the unmounted `/api/auth/*` routes, and an
  unknown path. It made no writes to testing data.
- Planted-vulnerability proofs only on throwaway databases: `ci_*` (vitest global setup) for the two IDOR plants, and
  `preview_*` (`pnpm run pipeline preview`, :3399) for S4. None ran on development, testing or production data.
- Secrets were checked only as properties (set or unset, length, equality by hash). No value was printed or copied.
