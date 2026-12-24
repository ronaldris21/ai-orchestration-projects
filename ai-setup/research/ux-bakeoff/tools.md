# Tools for better agent-made UI/UX (researched late December 2026)

Stack: Next.js 16, React, TS, Tailwind 4, shadcn/ui on Base UI, Playwright, pnpm; Claude Code on a Mac; agents can't sign up or pay.

**How to read this**
- Stars, license, last push ("push") and latest release ("rel") come from the GitHub API for the linked repo, read on the research date. Stars show popularity, not quality.
- Nothing was installed or run. "How used" describes the documented route, not something tested here.
- "unverified" = third-party source or not checked. "not checked" = I did not look.
- Fit: H/M/L. Account: "none", or **owner** (needs owner).

## 1. Claude Code skills and plugins for design

| Tool | What it does | License | Cost / account | Maintenance | How used | Fit | Risks |
|---|---|---|---|---|---|---|---|
| [frontend-design](https://github.com/anthropics/claude-plugins-official/tree/main/plugins/frontend-design) | Anthropic's art-direction prompt: plan tokens and layout, self-critique, avoid AI clichés | Apache-2.0 | free / none | repo push 2026-12-21 | plugin / skill file | M (aimed at new, distinctive pages more than app screens) | low: text only |
| [Impeccable](https://github.com/pbakaus/impeccable) | 24 design commands (critique, audit, polish…), 63 deterministic detector rules, edit hook | Apache-2.0 | free / none | 130k★, rel 2026-12-21 | plugin, or `npx impeccable detect` (`--json`, SARIF, URL scan) | **H** | anonymous telemetry on by default for direction picks (`DO_NOT_TRACK=1`); installs command hooks that run even when model commands are denied; fetches a remote catalog |
| [taste-skill](https://github.com/Leonxlnx/taste-skill) | Anti-slop rules, 56 site + 20 dashboard directions, browser check scripts | MIT | free / none | 133k★, rel 2026-12-17 | plugin or `npx skills add`; needs Node 22+, Chrome | M-H | ships scripts and a Stop hook (full clone); sponsor links; opinionated |
| [ui-ux-pro-max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) | Searchable database of styles, palettes, fonts, stack rules | MIT | free / none | 169k★, rel 2026-08-13, push 2026-12-23 | skill + local Python search | M | large context surface; generic "style picking" can fight an existing design system |
| [web-design-guidelines](https://github.com/vercel-labs/agent-skills/tree/main/skills/web-design-guidelines) | Reviews code against Vercel's [Web Interface Guidelines](https://github.com/vercel-labs/web-interface-guidelines), output as `file:line` | MIT per README (GitHub detects none) | free / none | rel 2026-12-11 | skill; rules are a pinned, bundled snapshot with no network fetch | **H** | low; reads code, not pixels |
| [emilkowalski/skills](https://github.com/emilkowalski/skills) | Motion craft plus `break-ui` (worst-case data), `fix-layout-shift`, `pick-ui-library`, `learn-taste` | MIT | free / none | 68k★, push 2026-12-17 | plugin / `npx skills add` | **H** for break-ui and layout shift | one author's taste |
| [design-review workflow](https://github.com/OneRedOak/claude-code-workflows/tree/main/design-review) | Subagent + `/design-review` that drives the live UI: flows, responsive, polish, WCAG | MIT | free / none | 3.9k★, push 2026-10-09 | copy agent/command files; Playwright MCP | **H** as a template | aging; adapt, don't adopt |
| [hallmark](https://github.com/Nutlope/hallmark) · [ui-skills](https://github.com/ibelick/ui-skills) · [interface-design](https://github.com/Dammyjay93/interface-design) | Other anti-slop / UI-consistency skills | MIT | free / none | 72k★ push 2026-11-11 · 13k★ push 2026-12-22 · 6k★ rel 2026-06-12 | skill | M | overlap; stacking several gives conflicting rules |

Note: pick one generator-side skill and one reviewer. A [roundup search](https://superdesign.dev/blog/design-skills-reviewed) (vendor blog) says the same: choose by job, not popularity.

## 2. MCP servers and agent CLIs

| Tool | What it does | License | Cost / account | Maintenance | How used | Fit | Risks |
|---|---|---|---|---|---|---|---|
| [Playwright CLI](https://github.com/microsoft/playwright-cli) / [MCP](https://github.com/microsoft/playwright-mcp) | Drive the browser, screenshot, aria snapshot | Apache-2.0 | free / none | CLI rel 2026-12-17; MCP rel 2026-12-17 | **CLI + skill**: the README says it is more token-efficient than MCP; bundled since [Playwright 1.62](https://playwright.dev/docs/release-notes) as `npx playwright cli` | **H** | MCP exposes page-defined WebMCP tools by default (`--no-webmcp`) |
| [agent-browser](https://github.com/vercel-labs/agent-browser) | Alternative browser CLI for agents | Apache-2.0 | free / none | 57k★, rel 2026-12-15 | CLI | M (redundant with Playwright) | extra dependency |
| [Chrome DevTools MCP](https://github.com/ChromeDevTools/chrome-devtools-mcp) | Traces, console, network, `a11y-debugging` and LCP skills | BSD-3 | free / none | 64k★, rel 2026-12-17 | MCP, CLI, plugin | M-H | usage statistics on by default (`--no-usage-statistics`); CrUX calls (`--no-performance-crux`) |
| [shadcn MCP](https://ui.shadcn.com/docs/mcp) + [shadcn skill](https://ui.shadcn.com/docs/skills) | Search, view, install registry components; skill reads `shadcn info --json` (base lib, aliases) | MIT | free / none (private registries need tokens) | rel 4.24.1, 2026-12-04 | `pnpm dlx shadcn@latest mcp init --client claude`; `pnpm dlx skills add shadcn/ui` | **H** | third-party registries are arbitrary code: allowlist them and use `view` before `add` |
| [Storybook MCP](https://storybook.js.org/docs/ai/mcp/overview) | Component docs, story previews, story tests with a11y | MIT | free / none | addon 11.1.0, 2026-12-22 (the old [storybookjs/mcp](https://github.com/storybookjs/mcp) repo is archived; code moved into storybook) | `storybook add @storybook/addon-mcp`; needs dev server, Vite builder for some tools | M (only if you adopt Storybook) | setup and upkeep cost |
| [Figma MCP](https://developers.figma.com/docs/figma-mcp-server/rate-limits-access/) | Design context to code, and write to canvas | commercial | **owner**. View/Collab seats 20 calls/month; Dev 200–600/day; Full 5k–10k/day | [guide repo](https://github.com/figma/mcp-server-guide) push 2026-12-17 | remote/desktop MCP | L unless designs live in Figma | lock-in, seat cost |
| [Framelink Figma-Context-MCP](https://github.com/GLips/Figma-Context-MCP) | Community Figma layout reader | MIT | **owner** (Figma token) | 16k★, rel 2026-12-17 | MCP | L | token handling |
| [21st MCP (ex-Magic)](https://github.com/21st-dev/magic-mcp) | Find real components with code; UI check; builder tools for "21st AI" accounts | ISC (client) | **owner**: OAuth or API key (key is free; paid features unclear) | rel 2026-09-09, push 2026-12-23 | MCP / plugin | M | community code; queries leave the machine; old keys were reset |
| [Magic UI MCP](https://github.com/magicuidesign/mcp) | Search and install Magic UI components | MIT | free / none stated | 3.0.0, 2026-12-23 | MCP | L-M | marketing effects, not product UI |
| [HeroUI MCP](https://github.com/heroui-inc/heroui-mcp) | Docs for HeroUI v3 | MIT | free | rel 2026-11-26 | MCP | L (second design system) | — |
| [Community-Access accessibility-agents](https://github.com/Community-Access/accessibility-agents) | 113 a11y skills, edit gate, axe/Playwright MCP | MIT | free / none | 480★, rel 2026-10-28 | plugin | M | very large; edit gate can stall agents; five document tools send files to letitglow.app |
| [Deque axe MCP](https://github.com/dequelabs/axe-mcp-server-public) | Official axe scan + AI remediation | proprietary | **owner**: paid axe DevTools + key + Docker | push 2026-12-23 | MCP | L (the OSS axe library is enough) | cost, lock-in |

## 3. Generators and design agents

| Tool | What it does | Agent-drivable? | License | Cost / account | Maintenance | Fit | Risks |
|---|---|---|---|---|---|---|---|
| [Claude Design / `/design` in Claude Code](https://support.claude.com/en/articles/17440474-move-from-standalone-claude-design-to-claude) | Mockups and design systems as artifacts; `/design-sync` publishes a design system | yes, inside Claude Code (≥2.1.329 for design-sync) | commercial | existing Claude plan; **owner** to confirm plan/org toggle | standalone site closed 2026-12-14, now part of Claude | M-H | not covered by zero data retention for artifacts |
| [Google Stitch](https://stitch.withgoogle.com) · [SDK](https://github.com/google-labs-code/stitch-sdk) · [skills](https://github.com/google-labs-code/stitch-skills) | Prompt → screens with HTML + screenshot; variants | yes: MCP, SDK | SDK/skills Apache-2.0; service commercial | **owner**: Google account + API key; free with daily credits ([limit unverified](https://www.mindstudio.ai/blog/google-stitch-pricing-free-limits)) | skills push 2026-12-22 | M | Labs product; prompts leave machine; output is plain HTML, not your components |
| [v0](https://v0.app/docs/pricing) | Prompt → shadcn/Next code | [API v2](https://v0.app/docs/agents.md); MCP reported at https://v0.app/api/mcp (search summary, unverified) | commercial (`v0` npm pkg Apache-2.0) | **owner**; Free 7 messages/day, $5 credits; Plus $30/user; API plan terms unverified | npm 4.0.3, 2026-12-16 | M-H (same stack) | credits, lock-in; check Radix vs Base UI output |
| [Lovable](https://lovable.dev) | Prompt → full app | MCP at mcp.lovable.dev (search summary, unverified) | commercial | **owner** | active | L | builds apps, not one screen in your repo |
| [Bolt](https://bolt.new) / [bolt.diy](https://github.com/stackblitz-labs/bolt.diy) | Prompt → app; diy is self-hosted | no public API found | diy MIT | hosted **owner**; diy needs LLM key | diy rel 2026-11-15 | L | — |
| [Subframe](https://www.subframe.com/) | Design canvas that emits React+Tailwind; MCP | yes: MCP | commercial | **owner**; free 1 project; Pro about $20–29/editor (sources differ) | active | M | own component system; AI design tools spend Subframe credits |
| [Magic Patterns](https://www.magicpatterns.com) | Prompt → UI prototypes; MCP/API | yes | commercial | **owner**; free tier, $20+ (MCP on free tier: sources conflict) | active | L-M | credits |
| [Superdesign skill](https://github.com/superdesigndev/superdesign-skill) / [OSS repo](https://github.com/superdesigndev/superdesign) | Design drafts and variants on a canvas | CLI | skill MIT; repo AGPL-3 + commercial files | **owner**: `superdesign login`; generation is remote | skill push 2026-08-21; repo push 2026-06-29 (stale) | L-M | not local despite "open source"; code context may be sent |
| [Open Design](https://github.com/nexu-io/open-design) | Local-first design workspace driven by your coding agent | yes (local) | Apache-2.0 | free; model access via your agent (not verified) | 113k★, rel 2026-12-09 | M, worth a spike | large young app, audit before running |
| [Onlook](https://github.com/onlook-dev/onlook) | Visual editor for React/Tailwind | mostly human-driven | Apache-2.0 | self-host or hosted | rel 2026-11-19 | L | — |
| [Dyad](https://github.com/dyad-sh/dyad) | Local app builder (v0 alternative) | no (GUI) | Apache-2.0 + licensed `src/pro` | free, own LLM key (**owner**) | rel 2026-12-14 | L | — |
| Figma Make · [Uizard](https://siliconcanals.com/uizard-acquired-by-miro/) (Miro) · [Galileo](https://banani.co/blog/galileo-ai-features-and-alternatives) | Make needs a paid Full seat; Galileo is now Stitch | no useful route | commercial | **owner** | Galileo discontinued as a product | L | skip |

## 4. Component and motion libraries

| Library | What it gives | License | Cost / account | Maintenance | How used | Fit | Risks |
|---|---|---|---|---|---|---|---|
| [shadcn blocks & registries](https://ui.shadcn.com/docs/changelog) | Screen blocks; Base UI is the default since July 2026 | MIT | free | rel 2026-12-04 | CLI / MCP | **H** | `add` overwrites; review diffs |
| [Base UI](https://github.com/mui/base-ui) | Accessible primitives (no date picker in [its docs index](https://base-ui.com/llms.txt)) | MIT | free | rel 1.10.0, 2026-12-18 | npm; llms.txt | **H** (already in use) | — |
| [react-day-picker](https://github.com/gpbl/react-day-picker) | Calendar; what [shadcn's date picker](https://ui.shadcn.com/docs/components/base/date-picker) uses (with date-fns) | MIT | free | rel 10.0.3, 2026-12-13 | `shadcn add calendar` | **H** | check major version against the installed shadcn Calendar |
| [React Aria Components](https://github.com/adobe/react-spectrum) | Best-in-class date/time fields, i18n; shadcn has a React Aria variant | Apache-2.0 | free | rel 1.23.0, 2026-12-02 | npm / shadcn | M-H for segmented time entry | second primitive layer |
| [coss ui](https://github.com/cosscom/ui) ([docs](https://coss.com/ui/docs)) | Base UI + Tailwind copy-paste set (Cal.com) | MIT per GitHub | free | push 2026-12-04 | copy/registry | M-H | check parts for other licenses before copying |
| [Recharts](https://github.com/recharts/recharts) (shadcn charts) | Charts | MIT | free | rel 2026-11-29 | npm | H for reports | — |
| [Tremor](https://github.com/tremorlabs/tremor) | Dashboard components | Apache-2.0 | free | **push 2025-10-10, effectively stale** | copy | L | unmaintained |
| [Motion](https://github.com/motiondivision/motion) | Animation library | MIT | free | push 2026-12-24 | npm | M (CSS first) | bundle size, motion overuse |
| [Magic UI](https://github.com/magicuidesign/magicui) · [Motion Primitives](https://github.com/ibelick/motion-primitives) | Animated effects | MIT | free | push 2026-12-23 · 2026-09-28 | registry | L-M | landing pages only |
| [Aceternity](https://ui.aceternity.com/pricing) | Animated blocks | proprietary license | free subset; $169–199 (**owner**) | active | copy | L | no redistribution in templates |
| [React Bits](https://github.com/DavidHDev/react-bits) · [Animate UI](https://github.com/imskyleen/animate-ui) | Animated components | **MIT + Commons Clause** | free | active | registry | L | license limits resale |
| Origin UI ([experiments](https://github.com/origin-space/ui-experiments)) | Former shadcn-style collection | no license detected on experiments repo | free | push 2025-12-12 | copy | L | stale; check license (link to coss not verified) |

## 5. Automated UI quality checks

| Tool | What it checks | License | Cost / account | Maintenance | How used | Fit | Risks / limits |
|---|---|---|---|---|---|---|---|
| [@axe-core/playwright](https://github.com/dequelabs/axe-core-npm) | WCAG violations in the rendered page | MPL-2.0 | free / none | 4.14.1, 2026-11-24 | npm in e2e | **H** | catches only part of accessibility |
| [Playwright `toHaveScreenshot` + aria snapshots](https://playwright.dev/docs/release-notes) | Visual and semantic regression; Blink diff mode (1.66) | Apache-2.0 | free / none | rel 1.66.1, 2026-12-18 | test runner | **H** | guards change, does not judge quality; baselines are OS-specific; agents must not blindly update them |
| [Lighthouse CI](https://github.com/GoogleChrome/lighthouse-ci) | Perf, a11y, best practices budgets; CLS | Apache-2.0 | free / none | 0.18.0, 2026-12-17 | `@lhci/cli` | M-H | noisy locally; use medians; don't upload to public storage |
| [pa11y-ci](https://github.com/pa11y/pa11y-ci) | URL-list a11y runner | LGPL-3.0 | free | 5.0.0, 2026-10-05 | CLI | L-M (duplicates axe) | — |
| [eslint-plugin-better-tailwindcss](https://github.com/schoero/eslint-plugin-better-tailwindcss) | Tailwind 4 unknown, conflicting, restricted classes (ESLint/Oxlint) | MIT | free | 4.12.0, 2026-12-08 | lint | **H**: `no-restricted-classes` can ban raw palette and arbitrary values (my suggested config, untested) | tune to avoid noise |
| [eslint-plugin-tailwindcss](https://github.com/francoismassart/eslint-plugin-tailwindcss) | Alternative Tailwind linter | MIT | free | 4.4.0, 2026-08-21 | lint | M | pick one |
| [DESIGN.md CLI](https://github.com/google-labs-code/design.md) | Lints token file (refs, contrast), diffs versions, exports Tailwind 4 `@theme` | Apache-2.0 | free / none | 0.4.0, 2026-07-27 | `npx @google/design.md lint` | **H** | young spec; checks the token file, not the code |
| [stylelint declaration-strict-value](https://github.com/AndyOGo/stylelint-declaration-strict-value) | Forces variables for colors etc. in CSS | MIT | free | push 2026-12-11 | stylelint | L (little hand CSS in Tailwind) | — |
| [eslint-plugin-jsx-a11y](https://github.com/jsx-eslint/eslint-plugin-jsx-a11y) | Static JSX a11y | MIT | free | rel 6.10.2 (GitHub release 2025-01), slow | lint | M (Next's config includes some) | slow upkeep |
| Layout detectors: [layout-inspector](https://github.com/Rixmerz/layout-inspector), [layout-guards](https://github.com/stavares843/layout-guards), [playwright-layout-inspector](https://github.com/spelech/playwright-layout-inspector) | Overlap, clipping, overflow, tap targets | MIT | free | **all 0★, created 2026** | copy ideas | M | supply chain: do not depend on them; write ~50 lines of your own geometry assertions |
| [react-doctor](https://github.com/millionco/react-doctor) | React code health for agents | modified MIT | free | rel 2026-11-13 | CLI | M (code, not UX) | license differs from MIT |
| [Chromatic](https://chromatic.com/pricing) | Hosted visual review | CLI MIT; service commercial | **owner**; 5k snapshots/month free, Chrome only | CLI 19.0.3, 2026-12-18 | CLI in CI | M | screenshots leave machine |
| [Argos](https://github.com/argos-ci/argos) | Hosted visual review with agent focus | MIT (self-hostable) | **owner**; [free hobby 5k](https://argos-ci.com/blog/visual-testing-pricing) (commercial terms: sources conflict) | push 2026-12-22 | reporter/CLI | M | hosted upload |
| [odiff](https://github.com/dmtrKovalenko/odiff) / [pixelmatch](https://github.com/mapbox/pixelmatch) / [reg-suit](https://github.com/reg-viz/reg-suit) | Local image diff | MIT / ISC / MIT | free | active | lib | L (Playwright covers it) | — |
| [Lost Pixel](https://github.com/lost-pixel/lost-pixel) | — | MIT | — | **archived; team joined Figma** | do not adopt | — | dead |
| [BackstopJS](https://github.com/garris/BackstopJS) | Visual regression | MIT | free | release tag stale (2019), push 2026-10 | skip | L | — |

I found no maintained, established "UX heuristic linter" beyond Impeccable's detector and the guideline-review skills.

## 6. Vision-critique loops: what the evidence says

| Source | Finding | Takeaway |
|---|---|---|
| [Vision-guided refinement, arXiv 2604.05839](https://arxiv.org/html/2604.05839) (Apr 2026, ICLR workshop) | VLM critic on rendered pages. Sonnet 4.5 self-improvement +4.9/5.8/6.1% over cycles 1–3; +10.8% taking the best candidate. No-critic refinement was only +1.5% (on a smaller Qwen model). Judge agreed with humans 69.5% | Cap at 1–2 rounds; **keep the best version, not the last**; gains are modest; the "best" figure is inflated because the same judge picks and scores |
| [Designer feedback, arXiv 2509.16779](https://arxiv.org/abs/2509.16779) | Models tuned on 21 designers' comments/sketches were preferred over baselines | Concrete, localized critique beats a preference score (training result, applying it to prompting is my inference) |
| [Self-critique for GUI generation, arXiv 2412.11328](https://arxiv.org/pdf/2412.11328) | A separate critic's feedback beat "just refine it" (search excerpt) | Separate critic agent from builder |
| [RubSE, arXiv 2608.24138](https://arxiv.org/pdf/2608.24138) | Rubric-structured, localized, persistent feedback to avoid large unfocused rewrites (screenshot-to-code; excerpt) | Critique as a checklist with element + fix, carried across rounds |
| [UICrit](https://arxiv.org/html/2407.08850v3) · [dataset](https://github.com/google-research-datasets/uicrit) | Mobile UI critiques with bounding boxes and ratings; few-shot use helps, still below human experts | Rubric inspiration only; repo archived, mobile, no license detected |
| [PerceptUI, arXiv 2606.05697](https://arxiv.org/pdf/2606.05697) | Human critiques still beat all LLM methods (excerpt) | Don't treat an LLM score as ground truth |
| [Arena WebDev](https://arena.ai/leaderboard/code/webdev/frontend) · [Design Arena](https://www.ycombinator.com/companies/design-arena) | Blind pairwise human votes (Arena uses Bradley-Terry) | Judge before/after **pairwise and blind, order swapped**, instead of absolute 1–10 scores; leaderboards can guide model choice |

Arena pairwise protocol applied to your own screens is my proposal, not a published result.

## Top 8 approaches for redesigning one screen

Scorecard first, so "better" is measurable. Capture before and after at 375/768/1440, light and dark, with empty, typical and worst-case data: axe violations; detector findings; overflow/clipping/small-target count; token-lint violations; clicks and keystrokes for the main task; Lighthouse CLS and a11y; blind pairwise verdict.

| # | Approach | How to measure | Tag |
|---|---|---|---|
| 1 | **Separate critic loop**: Playwright CLI screenshots + aria snapshot → critic agent with a written rubric (start from the [design-review workflow](https://github.com/OneRedOak/claude-code-workflows/tree/main/design-review)) → builder fixes; ≤2 rounds, keep best | rubric items failing; task step count | runnable-now |
| 2 | **Impeccable** `detect <url> --json` as before/after counter, plus `critique`/`audit` (set `DO_NOT_TRACK=1`) | finding count | runnable-now |
| 3 | **axe + layout gate**: `@axe-core/playwright` and own geometry assertions for overflow, clipping, 24px targets; worst-case data as in [`break-ui`](https://github.com/emilkowalski/skills) | violations → 0 | runnable-now |
| 4 | **Token contract**: DESIGN.md lint + better-tailwindcss unknown/conflicting/restricted classes | lint violations → 0 | runnable-now |
| 5 | **Compose from shadcn Base UI blocks** via shadcn skill/MCP (official registry only), react-day-picker for dates | less custom UI code; axe stays clean | runnable-now |
| 6 | **Guideline code review** with Vercel `web-design-guidelines` | `file:line` findings | runnable-now |
| 7 | **2–3 variants, blind pairwise pick** (frontend-design or taste-skill for direction; judge sees shuffled screenshots) | win rate against the current screen | runnable-now |
| 8 | **External divergent mockups** (Stitch MCP, or v0 API) as references, then rebuild with your components | does a variant win #7's comparison | needs-owner-account |

Then lock the result with `toHaveScreenshot` + aria snapshots and a Lighthouse CI budget (both free and local). Claude Design `/design` is an alternative for #8 if the owner's plan already allows it.

"Runnable-now" means no account or key; it still requires adding packages or skills, which this research did not do.

## Adoption cautions
- Skills and plugins are instructions plus sometimes scripts and hooks: pin a commit, read before installing, vendor into the repo rather than auto-updating.
- Start with at most one taste skill. Several together conflict and cost tokens.
- Turn off telemetry: Impeccable (`DO_NOT_TRACK=1`), Chrome DevTools MCP (`--no-usage-statistics`).
- A human should spot-check the final screen. The automated judge is weak evidence ([69.5% agreement](https://arxiv.org/html/2604.05839)).
