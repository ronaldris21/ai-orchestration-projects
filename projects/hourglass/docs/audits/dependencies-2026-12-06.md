# Dependency review, Sprint 3 start (2026-12-06)

Ticket CLK-59 (Jira CLOCK-62). Phase 1: triage and plan only. No dependency was changed. Upgrades and QA happen at Sprint 3 start from section 4.

Commands run in `projects/hourglass` on `origin/dev` at 49c2f64 (pnpm 12.26.0): `pnpm audit --prod`, `pnpm audit`, `pnpm outdated`.

## 1. Advisories

| Scope | Result |
|---|---|
| `pnpm audit --prod` | 0 advisories (275 prod deps) |
| `pnpm audit` (all) | 1 moderate, 0 low/high/critical |

| ID | Package | Severity | Path | Triage |
|---|---|---|---|---|
| GHSA-67mh-4wv8-2f99 | esbuild 0.18.20 (`<=0.24.2`, patched `>=0.25.0`): any website can send requests to the esbuild dev server and read the response | moderate | `drizzle-kit > @esbuild-kit/esm-loader > @esbuild-kit/core-utils > esbuild` | **Ignore as dev-only.** Reached only through drizzle-kit (a devDependency; also a better-auth peer), which is a CLI that never starts `esbuild --serve`. Nothing ships in the app image. The fix is not available yet: drizzle-kit 0.31.11 is the `latest` tag and still depends on `@esbuild-kit/esm-loader`. Options if we want it gone: a pnpm `overrides` entry for `@esbuild-kit/core-utils>esbuild` to `^0.25`, or drizzle-kit 1.0.0-rc.6 (a pre-release, not recommended for migrations). Re-check at each sprint start. |

## 2. Outdated packages

`pnpm outdated` lists 5 packages. Everything else, including every critical package, is already at the registry `latest`.

| Package | Type | Current | Wanted | Latest | Major? | Critical? | Decision |
|---|---|---|---|---|---|---|---|
| `tailwindcss` | dev | 4.3.3 | 4.3.3 (pinned) | 4.3.5 | patch | yes | Upgrade with `@tailwindcss/turbopack` as one family. They are pinned exactly and must move together. Patch notes not read (not a major). |
| `@tailwindcss/turbopack` | dev | 4.3.3 | 4.3.3 (pinned) | 4.3.5 | patch | yes | Same commit as `tailwindcss`. |
| `lucide-react` | prod | 1.87.0 | 1.87.0 | 1.88.0 | minor | no | Upgrade. Icon additions only, as far as semver says. |
| `typescript` | dev | 5.9.3 | 5.9.3 | 7.0.2 | **major (5 to 7)** | no, but gates tooling | **Defer.** Do not take 7.x yet; see below. |
| `@types/node` | dev | 24.19.4 | 24.19.4 | 26.6.11 | **major (24 to 26)** | no | **Stay on `^24`.** `engines` is `>=24 <25`, so the types must match the runtime. Revisit when the runtime moves to Node 26. |

### Majors: breaking changes (primary sources)

**typescript 5.9.3 to 7.0.2.** Source: official announcement, https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/ (release page: https://github.com/microsoft/typescript-go/releases, tag `typescript/v7.0.2`). 7.0 is the native (Go) port and adopts 6.0's defaults:
- Defaults changed: `strict: true`, `module: esnext`, `noUncheckedSideEffectImports: true`, `libReplacement: false`, `stableTypeOrdering` always on, `rootDir` defaults to `./`, **`types` defaults to `[]`** (globals such as `node` must be listed explicitly).
- Hard errors: `target: es5`, `downlevelIteration`, `moduleResolution: node/node10/classic`, `module: amd/umd/systemjs/none`, `baseUrl`, `esModuleInterop` or `allowSyntheticDefaultImports` set to false, `alwaysStrict: false`, `asserts` on imports. Passing file paths on the command line fails when a `tsconfig.json` is present, unless `--ignoreConfig`.
- Template literal inference keeps Unicode code points together.
- **No programmatic API in 7.0** (a new one is expected in 7.1). Tools that call the TS API must stay on 6.0 via the `@typescript/typescript6` alias. Language-server plugins are not supported yet.
- Impact here: `typescript-eslint` (pulled by `eslint-config-next@16.5.0`) declares `typescript >=4.8.4 <6.1.0` and needs the API, so `pnpm lint` would break. `next build` and the `next` TS plugin in `tsconfig.json` (`plugins: [{name: "next"}]`) also use the TS API. Our tsconfig sets `types` implicitly (relies on default `@types/*` discovery), so it needs `types` listed on 6.0+.
- Recommended path: typescript 6.0.3 first (inside typescript-eslint's range, surfaces the 7.0 deprecations as warnings), then 7.x only as a side-by-side `tsc` for typecheck (`"@typescript/native": "npm:typescript@^7.0.2"`) once 7.1's API ships and typescript-eslint supports it.

**@types/node 24.19.4 to 26.6.11.** Source: Node.js 26.0.0 release notes, https://nodejs.org/en/blog/release/v26.0.0. The DefinitelyTyped page has no changelog, so the types diff is not recorded; the runtime breaking changes are: removed `http.Server.prototype.writeHeader()`, legacy `_stream_*` modules and `--experimental-transform-types`; `module.register()` and DEP0201/0203/0204 deprecated; Temporal on by default; `NODE_MODULE_VERSION` 147 (native addons must be rebuilt). Not applicable while `engines` pins Node 24.

## 3. Lockfile, install scripts and maintainers

- `pnpm-lock.yaml` has 2 commits, both on 2026-12-06 (the rename to hourglass and CLK-52). There is no earlier lockfile to diff against, so this review sets the baseline. The only packages added since the rename are `libpg-query@18.3.0` and `@pgsql/types@18.0.0` (CLK-52). `libpg-query` has a single maintainer (`pyramation`), is pinned exactly and has no install script.
- Install scripts (checked in `node_modules/.pnpm`): only `esbuild` (0.18.20, 0.25.12, 0.28.2) has `postinstall`. `pnpm-workspace.yaml` `allowBuilds` allows `esbuild` and blocks `sharp` and `unrs-resolver`. No new or unexpected install script.
- Maintainers (npm, today, recorded as the baseline for the next review): next (Vercel bots plus 2 people), react (Meta), better-auth (1: bekacru), drizzle-orm (4), postgres (1: porsager), @playwright/test (Microsoft), vitest (5), tailwindcss (3). No package was replaced. Single-maintainer critical packages to watch: better-auth, postgres.
- Duplicate versions worth knowing: three esbuild versions, one of them the vulnerable 0.18.20.

## 4. Upgrade plan (Sprint 3 start)

One package or family per commit, ordered by risk (lowest first). After every commit run `pnpm typecheck && pnpm lint && pnpm test:unit && pnpm test:integration`, and `pnpm pipeline ci` before the PR leaves draft.

| # | Commit | Risk | Tests that cover it | Uncovered, QA checks by hand or with new tests |
|---|---|---|---|---|
| 1 | `lucide-react` 1.87.0 to 1.88.0 | low | typecheck (icon names are imports, a removed icon fails to compile); `shell.spec.ts`, `tracker-list.spec.ts` | Visual pass over the sidebar, timer bar, `⋮` menu and empty states for missing or changed icons. |
| 2 | `tailwindcss` + `@tailwindcss/turbopack` 4.3.3 to 4.3.5 | medium (styling engine, whole UI) | `theme.spec.ts`, `narrow-viewport.spec.ts`, `shell.spec.ts`; `next build` through `pnpm build` | No visual regression tests exist. QA screenshots every page (Tracker, Calendar, Reports, Projects, Clients, Tags, Team, Settings, Profile, Login, Signup, Invite, Welcome) in light and dark at 1280 px and 375 px and compares to the PR screenshots in `docs/pr-shots`. Candidate test ticket: Playwright screenshot baselines. |
| 3 | `typescript` 5.9.3 to 6.0.3 (in range for typescript-eslint; needs `^6` in `package.json`) | high | `pnpm typecheck`, `pnpm lint`, `pnpm build`, whole pipeline | Fix surfaced deprecations (set `types` explicitly, check `moduleResolution: bundler` and `paths`). Check that the editor `next` plugin still works. Not allowed to change runtime behaviour. |
| 4 | `typescript` 7.x | blocked | n/a | Do not do this sprint. Revisit when TS 7.1 ships its API and typescript-eslint supports it, then add the side-by-side alias for `tsc` only. File a follow-up ticket. |
| 5 | `@types/node` 26 | blocked | n/a | Keep `^24` until `engines` moves to Node 26. |
| 6 | esbuild advisory | optional | `db:generate`, `db:migrate`, `migrations` check, `check-migrations.test.ts`, `migrations.test.ts`, `rebase-migration.test.ts` | If we add the override for `@esbuild-kit/core-utils>esbuild`: run `pnpm db:generate` on a scratch schema change and confirm the output is identical to before. Otherwise leave as ignored dev-only. |

Order rationale: commits 1 and 2 are small and independent. Commit 3 touches every build gate, so it goes last, alone, to make a revert trivial.

### Flows the existing tests do not cover (QA agent pass; each becomes a `type: chore`, `source: CLK-59` test ticket)

Based on the specs present in `tests/e2e` (auth, clients, health, narrow-viewport, projects, shell, tags, team, theme, timer, tracker-list) and `tests/integration`:
- Calendar page (`/calendar`): week grid render, create/move/resize entries. No e2e spec.
- Reports page (`/reports`): Summary, Detailed, Weekly, filters, export. No e2e spec.
- Settings (`/settings`) and Profile (`/profile`): no e2e spec.
- Invite acceptance (`/invite/[token]`) and `/welcome`: covered at most indirectly through `team.spec.ts` and `auth.spec.ts`; check they are asserted.
- Visual regressions after the Tailwind bump: no screenshot tests.
- Production build and start (`pnpm build`, Docker image) boot test beyond `tests/smoke/deploy.spec.ts`.

Final gate for the upgrade PR: full `pnpm pipeline ci`, then the `docs/regression.md` checklist on testing (:3100).
