# `src/db/seed`

Deterministic generator of realistic workspace data (CLK-17). **Pure**: no DB, no clock, no host time zone.
The DB writers (`write.ts`, `ensure.ts`, `run.ts`; used by `pnpm db:seed` and `pnpm db:seed:customers`) sit on top of it.

```ts
import { DEMO_CO, DEV_SPECS, generateWorkspace, generateWorkspaces, summarize } from "@/db/seed";

const rows = generateWorkspace(DEMO_CO, { seed: "dev", now: new Date() });
// → { key, workspace, users, members, clients, projects, tags, entries, entryTags, rates }
```

Same `seed` + `now` + `rowIdSeed` + spec → identical rows (ids included). Only the workspace and user ids ignore `rowIdSeed` (and `now`):
they are the ownership key. The DB writer passes a fresh random `rowIdSeed` per workspace, so client, project, tag and entry ids are random per run. Each workspace and each member draws from its own random
stream, so adding a workspace or a member never reshuffles the others. Pass `now` in; never read the clock here.

## Rows

Property names are the Drizzle ones (`startedAt` for `started_at`), so a writer can insert them as they are. Ids are
generated here: uuid for workspaces, clients, projects, tags and entries; a 32-char hex string for users (better-auth ids
are text). `users[].hasLogin` is not a column: it tells the writer whether to give the user a password (the persona
password) or an unusable one. `entryTags` carries `workspaceId` for CLK-13's composite foreign key. Entries are never
running (`endedAt` is always set).

## Realism rules (all tested)

- Entries sit on workdays around 9:00–18:00 **in the member's own time zone**, 3–8 a day, with a lunch gap, and never
  overlap for one user. Some days are only partly tracked.
- Share of entries with a project 85%, with one or two tags 60%, billable follows the project default except for 10%.
  The shares are met exactly (rounded), not on average. Entries without a project are not billable.
- Descriptions come from the project's list; entries without a project use `genericDescriptions`.
- A day's work clusters on 1–3 projects; members only track their `projectKeys`.
- A few entries cross local midnight (they belong to their start day) and a few workdays are missing (vacation blocks,
  never in the last 3 workdays). `alwaysWorkLastDay` keeps "Yesterday" populated for the demo login even on a weekend.
- `travel` moves a member to another zone for a stretch (Nomad Dev works from Lisbon for a week).
- History is the `weeks * 7` local days ending yesterday in the member's home zone, and nothing ends after `now`.

## Specs

`specs.ts`: `DEMO_CO` (6 members, 4 clients, 10 projects, 6 tags, 8 weeks; login `demo@hourglass.test`) and the three customers from
`docs/vision.md` (`BRIGHTLINE_STUDIO`, `NOMAD_DEV`, `KESTREL_ACCOUNTING`). `customers.ts`: the twins (`twinOf`), the sandboxes, `DEPLOY_SMOKE`,
`PRODUCTION_SPECS` (12 specs, every email `.test`, matching `docs/personas.md`), `CUSTOMER_SEED` and `DEV_SPECS` (what `db:seed` loads).
A member's `passwordKey: "smoke"` makes their password the smoke secret instead of the persona one.

`validateWorkspaceSpec` / `validateSeedSpecs` return every problem with a spec (unique emails across workspaces, one
owner, known clients/projects/time zones, lowercase `#rrggbb` colors, 1–8 entries per day, …); `generateWorkspace`
throws on an invalid spec. `summarize(rows)` gives row counts per table and total hours for the `db:seed` printout.

## Writers

`ensureWorkspaces(db, { specs, seed, now, passwords })` (`ensure.ts`) is insert-only and takes the seed lock (`lock.ts`). Per workspace: **skip** when its
generated id exists, **blocked** when one of its login emails or user ids is taken (never adopted), otherwise **create** in one transaction (`write.ts`:
accounts as better-auth stores them, the workspace, members, clients, projects, tags, entries with `projectId`, entry tags, billable rates). It never updates, deletes or
truncates. Every error it throws is a `SeedError` naming only SQLSTATE, constraint and table. `scripts/lib/row-digest.ts` proves a run changed nothing it
shouldn't (md5 multisets per table).

`seedDatabase(db, { specs, password, reset, seed, now })` (`run.ts`) is what `pnpm db:seed` calls: with `reset: true` it first calls `assertLocalDevClient`
(`src/db/target-guard.ts`), which refuses any client that does not resolve to the local development database, then truncates (`reset.ts`) and writes with the
same writer under the same lock. `addWorkspaces` is `pnpm db:seed:customers`: `assertDevOrThrowawayClient` (the development database or a throwaway
`ci_*`/`preview_*` one on the testing server), then `ensureWorkspaces`. `scripts/seed.ts` also runs `guard.ts` before opening a connection.

Generic helpers (`../target-guard.ts`, `guard.ts`, `accounts.ts`, `lock.ts`, `reset.ts`, `scripts/lib/personas.ts`) must not name time-tracking concepts
(`helpers-generic.test.ts`), so a project template can keep them. The generator, specs, types, `ensure.ts` and `write.ts` are Hourglass's own.
