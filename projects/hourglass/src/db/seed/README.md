# `src/db/seed`

Deterministic generator of realistic workspace data (CLK-17). **Pure**: no DB, no clock, no host time zone.
The DB writer (`write.ts`, `run.ts`, used by `pnpm db:seed` and later CLK-18's `db:seed:customers`) sits on top of it.

```ts
import { DEMO_CO, DEV_SPECS, generateWorkspace, generateWorkspaces, summarize } from "@/db/seed";

const rows = generateWorkspace(DEMO_CO, { seed: "dev", now: new Date() });
// → { key, workspace, users, members, clients, projects, tags, entries, entryTags }
```

Same `seed` + `now` + spec → identical rows (ids included). Each workspace and each member draws from its own random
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

## Specs (`specs.ts`)

`DEMO_CO` (6 members, 4 clients, 10 projects, 6 tags, 8 weeks; login `demo@hourglass.test`), and the three customers from
`docs/vision.md`: `BRIGHTLINE_STUDIO`, `NOMAD_DEV`, `KESTREL_ACCOUNTING` (emails match `docs/personas.md`).
`DEV_SPECS` is what `db:seed` loads into development; `CUSTOMER_SPECS` is the set CLK-18 seeds into production.

`validateWorkspaceSpec` / `validateSeedSpecs` return every problem with a spec (unique emails across workspaces, one
owner, known clients/projects/time zones, lowercase `#rrggbb` colors, 1–8 entries per day, …); `generateWorkspace`
throws on an invalid spec. `summarize(rows)` gives row counts per table and total hours for the `db:seed` printout.

## Writer

`seedDatabase(db, { specs, password, reset, seed, now })` (`run.ts`) generates, optionally empties every application table
(`reset.ts`), then writes each workspace (`write.ts`): accounts as better-auth stores them (`user` plus a `credential`
`account` hashed with `better-auth/crypto`), the workspace through `createWorkspace`, other members, then the product rows.
With `reset: true` it first calls `assertLocalDevClient` (`src/db/target-guard.ts`), which refuses any client that does not resolve to the local development database (without `reset` it also accepts a throwaway `ci_*`/`preview_*` database on the testing server via `assertDevOrThrowawayClient`), and it holds an advisory lock so two seeds never interleave; `scripts/seed.ts` also runs `guard.ts` before opening a connection. Tests that reset use a throwaway database on the development server.

Generic helpers (`../target-guard.ts`, `guard.ts`, `accounts.ts`, `reset.ts`, `scripts/lib/personas.ts`) must not name time-tracking concepts
(`helpers-generic.test.ts`), so a project template can keep them. The generator, specs, types and `write.ts` are
Hourglass's own.

Not written yet: `entries.projectId` and `entryTags` (CLK-13 adds the column and table). Workspace ids are assigned by the
database, so two runs agree on everything except those ids.
