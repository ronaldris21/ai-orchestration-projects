# pstack (Lauren Tan / poteto): research notes

Researched 2026-12-05. Primary source: a read-only sparse clone of `cursor/plugins` at commit `ab87fbc2134ca71833bfb23e44ac4cb398960053` (2026-12-05), pstack version **0.15.51**. Nothing was installed.

## 1. What it is and where it lives

- **Canonical source:** https://github.com/cursor/plugins/tree/main/pstack, inside Cursor's official plugin repo (`cursor/plugins`). There is **no `poteto/pstack` repo**. The author is Lauren Tan (poteto; links to https://x.com/poteto), who works at Cursor and is on the React core team.
- **Claude Code build:** a generated copy at https://github.com/cursor/plugins/tree/main/harness/pstack/claude-code. The repo-root marketplace file https://github.com/cursor/plugins/blob/main/.claude-plugin/marketplace.json (marketplace name `cursor-plugins`) lists `pstack` with `source: ./harness/pstack/claude-code`. A script, `scripts/generate-pstack-harness-trees.mjs`, generates the copy, and CI fails when the copy is stale. So Claude Code support is **official and first-party**, not just a community port.
- **What kind of thing:** a **plugin made of skills, two subagents, playbooks and helper scripts**. It has **no hooks, no slash-command files (`commands/`), no MCP config and no settings**. Its own tagline: "if you want to go fast, go deep first... rigorous agent workflows you can parallelize with confidence." It is also a methodology. A router skill, `poteto-mode`, matches each task to one of 22 playbooks and applies 24 principles.
- **Key design trait:** every skill except `setup-pstack` sets `disable-model-invocation: true`. Skills fire only when you type the slash command or when `poteto-mode` (or another pstack skill) routes to them. They never auto-trigger from their descriptions.
- Author's stance from the README: "i don't believe in planning. the best spec is code." pstack ships no planning skill and relies on Cursor plan mode.

### Third-party mirrors and ports (found in search, not verified in depth)

- https://github.com/michael-denyer/pstack-claude: an unofficial MIT Claude Code port (`/plugin marketplace add michael-denyer/pstack-claude`). It is now mostly redundant with the official harness.
- https://github.com/backnotprop/pstack: a standalone mirror of plain Agent Skills (ravn-core's `promptify` cites it).
- https://github.com/0x7067/pstack: a fork (ravn-core's `verification-skill` cites it).
- `ericlitman/open-pstack` (for Claude Code and Codex), `pi-pstack` (for Pi), `chhoumann/t3-pstack`, and `potetos-for-everyone` (npm).
- Secondary write-ups: https://flaviocopes.com/pstack/, https://flaviocopes.com/poteto-mode/, https://www.theneuron.ai/explainer-articles/pstack-explained-lauren-tans-system-for-trustworthy-ai-agents/

Note: an unrelated `pstack` (https://github.com/peadar/pstack) prints process stack traces.

## 2. Full structure

```
pstack/
  .cursor-plugin/plugin.json   Cursor manifest (skills: ./skills/, agents: ./agents/, logo)
  plugin.json                  agent-plugins.org manifest, v0.15.51, MIT, author Lauren Tan
  LICENSE                      MIT, (c) 2026 Lauren Tan
  README.md                    install, usage, skill and principle tables
  agents/                      2 subagents
  skills/                      60 skills (poteto-mode holds 22 playbooks + scripts)
  docs/guide/01..10-*.md       10-chapter user guide (setup, poteto-mode, understand, design,
                               build-and-clean, verify-and-ship, overnight, principles,
                               make-it-yours, recipes-and-pitfalls)
  docs/harness/claude-code.md  Cursor-to-Claude-Code name mapping (tools, subagent fields, models, paths)
  automations/benny/           dormant Cursor-only automation pack (not registered as skills)
  assets/                      logo
```

The Claude Code tree (`harness/pstack/claude-code/`) holds `.claude-plugin/plugin.json`, `plugin.json`, `LICENSE`, `README.md`, `agents/`, `skills/` (the same 60) and `docs/`. It leaves out `automations/` and `assets/`.

### Agents (2)

| agent | purpose |
|---|---|
| `poteto-agent` | The delegate wrapper for every subagent spawned inside a `/poteto-mode` run. Before any work it reads `poteto-mode/SKILL.md` in full, principles index included. Default model `claude-opus-5-5-xhigh-fast`, runs in the background. |
| `comment-sicko` | A read-only comment reviewer that flags narration, banners, dead code and "workaround sermons". Usually reached through `/no-comments`. |

### Router skill and its playbooks

`poteto-mode` (crown icon) is the main entry point. On a task, it restates the goal and the smallest change that meets it. It matches the task to a playbook and copies the playbook's steps verbatim into the todo list. It then routes to other skills as each step fires and writes "unslopped" replies. It holds the inline principles index, autonomy rules (just do reversible work; always pause for force-pushes to shared branches, deploys, data deletion, customer messages), subagent and model-routing rules ("fresh subagents by default"), and reply style rules. `poteto-mode/worker.md` is a short rules file. Every spawned agent's kickoff must begin `Read <path>/worker.md before anything else.`, which is how operator rules reach nested agents. The file covers the bar, no extra gates, no question prompts, PR title and body format.

Playbooks in `skills/poteto-mode/playbooks/`:

| playbook | purpose |
|---|---|
| investigation | Read-only question (how, why, are we sure). |
| bug-fix | Reproduce, root-cause, fix with runtime evidence. |
| perf-issue | Trace a measured slowness against a baseline. |
| hillclimb | Scientific loop on one metric, one commit per accepted win. |
| runtime-forensics | Diagnose a live symptom (leak, idle CPU, glitch) from instrumentation. |
| trace-forensics | Diagnose a captured profile (cpuprofile, trace, spindump, heap snapshot). |
| feature | Trace, then `architect`, then a throughput checkpoint, then delegate code (mandatory review separation, `arena` when several shapes are valid), verify, small commits, `interrogate` if contested, open a PR. |
| refactoring | Behavior-preserving structural change. |
| prototype | Throwaway sketch to settle a design fork empirically. |
| visual-parity | Pixel-exact UI equivalence between two implementations. |
| authoring-a-skill | Write or edit a SKILL.md. |
| eval | Blinded test of how a skill or prompt change affects agent behavior. |
| babysit | Drive a PR or stack to merge-ready (conflicts, threads, CI). |
| shipping | Independent verifier per PR (PASS / PASS+NOTES / FAIL, never the author), land the contiguous verified run bottom-up, `git patch-id` check that a verdict still matches its code. |
| autonomous-run | Define a checkable exit predicate, `/loop` wake mechanism, smallest change per iteration, checkpoint each iteration with show-me-your-work, never relax the predicate. |
| autopilot-full | One owner agent per PR, run in parallel off trunk; a swarm that never wrote the code verifies each code-ready head; root countersigns any gate loosening; hourly `/loop` audit replaces stuck agents. |
| autopilot-stack | autopilot-full without the merge. |
| session-pickup | Resume a prior agent's work from its transcript, branch or cloud URL without redoing it. |
| pause-safely | Clean stop: `wip:` commit plus a resume note a cold-start agent can use. |
| multi-phase-plan | Work spanning phases or stacked PRs. |
| worktree-cleanup | Prune merged or abandoned worktrees and stale iOS simulators, gated on evidence. |
| opening-a-pr | Small ordered commits, conventional-commit title, briefing-style body; ends every other playbook. |

Also included: `references/bugbot-triage.md`, `scripts/watch-pr/` (a TypeScript/Bun PR and stack watcher with tests), `scripts/worktree-audit.sh` and `scripts/bootstrap.ts`.

### Workflow and utility skills (35, plus poteto-mode)

| skill | purpose |
|---|---|
| poteto-help | Onboarding: picks the right skill or playbook and hands you a prompt (`references/recipes.md`, `prompting.md`). |
| setup-pstack | Detects available models and writes a per-role model and budget rule (`~/.claude/rules/pstack-models.md` in Claude Code). |
| in-your-own-words | Agent plays back your goal and problem before starting. |
| sharpen | Rewrites a prompt to be deeper, not bigger. Does not do the task. |
| reframe | Supplies expert vocabulary and neighboring-field analogies for a fuzzy idea, then rewrites your description. |
| how | Walkthrough of how a subsystem works, plus placement and ownership questions. |
| why | Design rationale from commits and PR record, cited, inferences marked. |
| teach | Runs how + why and builds one plain explanation diagram by diagram. |
| recall | Rebuilds your recent context from chat history and the shared record. |
| ketchup | Catch-up on what changed since your last message, every pending decision listed. |
| ketchup-video | The same catch-up as a short subtitled slide video. |
| bro | Restates the last message in plain language. |
| blast-radius | What a change could break beyond its diff, with the safety fact proven by running code. |
| architect | Sketch types, signatures and module shape before code, stay in the loop during implementation. |
| arena | N parallel candidates (separate worktrees, multi-vendor runners), cross-vendor judge, pick a base, graft the best parts, verify. |
| swarm | Fan out N workers over slices or races, aggregate one PASS/ISSUES/BLOCKED report. |
| interrogate | Multi-model adversarial review; only findings proven by a run survive. Reports, does not fix. |
| figure-it-out | Designs an auditable playbook when none fits (large migration, unattended work). |
| show-me-your-work | Decision-trail TSV (what, why, evidence, result); `scripts/log.sh`. |
| tdd | Failing test first, only when requested or cheap. |
| benchmark-checklist | Vets a measured number before you report it. |
| create-verification-skill | Generates a project-local skill that drives your app like a user, with a feature map. |
| maintain-verification-skill | Keeps that verify skill and feature map honest (parallel readers + one live pass). |
| create-formal-verification-skill | Generates a project-local formal check (TLA+, Lean, etc.) for races, retries, state machines and parsers. |
| maintain-formal-verification-skill | Resyncs formal models after code changes; separates drift from real bugs. |
| statechart | Checks a TLA+ model or Lean 4 proof and draws it as Mermaid with shortest bug paths (large TS toolchain plus tests). |
| no-comments | Spawns Comment Sicko, fixes accepted findings. |
| no-prose | Replaces agent-facing prose with code, types, lints and tests; prunes the rest by blinded ablation. |
| unslop | Cuts AI tells from writing. |
| technical-writing | Diátaxis + Google style + STE + Global English standard for docs, PRs and commits. |
| typescript-best-practices | Type-system discipline grounded in TS syntax (`references/patterns.md`). |
| make-bot-ui | Dashboard whose buttons wake a Grok Bot over a webhook (niche). |
| automate-me | Mines your transcripts and drafts your own `<name>-mode` router skill on top of pstack. |
| reflect | Mines the current transcript for durable lessons, proposes edits to existing skills, waits for approval. |
| correct | Finds repeated agent mistakes in the repo and fixes each at the highest level that works (architecture, then types, then lint, then test, docs last), with a rule-to-enforcer table. |

### Principle skills (24, one rule each)

Core: laziness-protocol, foundational-thinking, redesign-from-first-principles, attack-the-premise, subtract-before-you-add, minimize-reader-load, outcome-oriented-execution, experience-first, exhaust-the-design-space, build-the-lever.
Architecture: model-the-domain, boundary-discipline, type-system-discipline, make-operations-idempotent, migrate-callers-then-delete-legacy-apis, separate-before-serializing-shared-state.
Verification: prove-it-works, fix-root-causes, sequence-verifiable-units, test-behavior-not-implementation, explain-the-number.
Delegation: guard-the-context-window, never-block-on-the-human.
Meta: encode-lessons-in-structure.

Each is `skills/principle-<name>/SKILL.md`. The README table gives each one's one-line rule.

### Referenced but not shipped

`/deslop`, `control-cli` and `control-ui` live in Cursor's `cursor-team-kit` plugin. `/loop`, `/create-skill` and `/babysit` are Cursor built-ins. Benny (Slack triage, then reproduce and fix) is Cursor Automations-only.

## 3. Install, multi-agent support, learning loop

**Install in Claude Code (from the README and `docs/guide/01-setup.md`):**

```
/plugin marketplace add cursor/plugins
/plugin install pstack@cursor-plugins
/pstack:setup-pstack        # writes ~/.claude/rules/pstack-models.md
/pstack:poteto-mode <task>
```

Auto-update is off for third-party marketplaces. Turn it on with `/plugin`, then Marketplaces, then `cursor-plugins`, then enable auto-update, or update once with `claude plugin update pstack@cursor-plugins`. In Cursor: `/add-plugin pstack`. Commands and agents get a `pstack:` prefix in Claude Code (`pstack:poteto-agent`).

**Claude Code caveats (from `docs/harness/claude-code.md`):** the skills are written in Cursor terms, and the agent translates them at run time from a mapping file:

- `Task` becomes `Agent`.
- `environment: "cloud"` becomes `isolation: "worktree"`.
- `readonly` becomes `Explore`.
- Cursor model slugs become `model` + `effort`. Non-Claude panel seats such as Gemini fall back to the session model, so arena, interrogate and panels **lose model-vendor diversity in Claude Code**.
- The `Skill` tool refuses most pstack skills (`disable-model-invocation`), so the agent `Read`s `skills/<name>/SKILL.md` directly.
- Cursor-only steps (Automations, Bugbot, cloud agents) are skipped with a one-line note.

**Multi-agent model:**

- *Roles:* the chat running `/poteto-mode` acts as lead/planner. It owns the playbook, the todo list and every spawn, and it reviews delegate diffs itself. `poteto-agent` delegates are the builders. Verifiers are independent agents "that did not write the code" (shipping, autopilot-full). `interrogate` adversaries and `arena` judges act as reviewers. Per-role models come from `setup-pstack`: code, judgment, swarm workers, arena runners, cross-judge pool, interrogate reviewers.
- *Worktrees and isolation:* each arena or interrogate candidate gets its own worktree. The guide insists on "own worktree per attempt", following principle separate-before-serializing-shared-state. A worktree-cleanup playbook handles the leftovers.
- *Verification:* principle prove-it-works; verify on the matching surface (inconclusive does not count as a pass); create/maintain-verification-skill for project-local app drivers; formal verification skills; patch-id-based verdict reuse; "green CI alone never authorizes a merge".
- *Handoffs:* `worker.md` propagates operator rules into every nested agent. Fresh-subagent-by-default with the full brief and prior report. The session-pickup and pause-safely playbooks. show-me-your-work decision trails, which autopilot-full requires so a replacement agent can resume after a VM dies. `ketchup` reports back to the human.
- *Long autonomy:* autonomous-run, autopilot-full and autopilot-stack with `/loop` heartbeats and stuck-agent replacement.

**Self-improvement loop:**

- `reflect`: transcript to approved skill edits. It copies the skill out of `plugins/cache/` into a local or user skills dir before editing.
- `correct`: repeated mistakes to structural enforcement plus a rule table.
- `no-prose`: prunes instructions that don't change behavior.
- `automate-me`: transcripts to a personal mode skill.
- The `eval` playbook: blinded evaluation of skill changes.
- principle encode-lessons-in-structure.

There is **no automatic hook-driven learning**. All of these are manual.

## 4. License

**MIT**, Copyright (c) 2026 Lauren Tan (`pstack/LICENSE`, https://github.com/cursor/plugins/blob/main/pstack/LICENSE). Per secondary sources, some imported `cursor-team-kit`/`thermos` material is (c) Cursor. That material is not in the pstack folder read here.

## 5. Comparison with ravn-core (installed: `ravn-core@ravn` v0.31.0, `ravnhq/ravn-core`)

Local path: `~/.claude/plugins/cache/ravn/ravn-core/0.31.0/` (MIT, (c) 2026 Ravn, "Ravn AI Enablement Team"). It holds 40 skills and 2 agents (`verifier`, `review-specialist`), plus `opencode/` and `pi/` adapters, Codex `agents/openai.yaml` per skill, and an empty `mcp.json`. It has no hooks of its own. A sibling Ravn plugin, `skill-nudge`, adds a hook module that suggests skills.

### Verdict: ravn-core is substantially derived from pstack, with explicit MIT attribution, and it is not a copy

28 of its 40 skills, plus the `verifier` agent, cite pstack in their `LICENSE.txt` or SKILL.md, most pinned to `cursor/plugins` commit `bf0c7cd8` (one to `43fc4fd5`). They are rewritten, not copied. The ravn versions have model-invocable trigger descriptions (pstack's are slash-only), and their text is often longer. For example, ravn's prove-it-works runs 313 words against pstack's 119, adding disclosure rules and a link to test-the-contract.

| ravn-core unit | pstack source (as attributed) |
|---|---|
| principle-attack-the-premise, -build-the-lever, -explain-the-number, -fix-root-causes, -make-operations-idempotent, -prove-it-works, -redesign-from-first-principles, -separate-before-serializing-shared-state, -subtract-before-you-add | the same-named pstack principles |
| principle-test-the-contract | principle-test-behavior-not-implementation |
| domain-modeling | principle-model-the-domain (+ Matt Pocock skills) |
| deprecate-and-migrate | principle-migrate-callers-then-delete-legacy-apis (+ Addy Osmani) |
| codebase-design | architect (+ Matt Pocock) |
| ship-this | principle-sequence-verifiable-units |
| bug-fix | tdd + bug-fix playbook |
| how, why, blast-radius, show-me-your-work, figure-it-out, statechart, typescript-best-practices | the same-named pstack skills |
| formal-verification-skill | create- and maintain-formal-verification-skill, merged |
| verification-skill | create-verification-skill (via the 0x7067/pstack fork) |
| session-pickup, pause-safely | the poteto-mode playbooks of the same name |
| babysit + `verifier` agent | the babysit and shipping playbooks |
| promptify | sharpen + reframe (+ pi-better, Felix Rieseberg) |

**Ravn-original or from other sources (no pstack counterpart):**

- `review-and-simplify` + `review-specialist`: risk-tiered specialist review; based on Ravn Symphony and Cloudflare. The closest pstack analogs are interrogate + no-comments + deslop.
- `learn-from-sessions`: Ravn-original. It is broader than pstack's `reflect` and `correct` combined: it scans many sessions across agents and covers environment friction.
- `web-qa`: from vercel-labs agent-browser dogfood. It roughly corresponds to pstack's reliance on `control-ui` from cursor-team-kit.
- `research`, `grilling`, `writing-for-agents`, `improve-codebase-architecture` (Matt Pocock); `explain-change` (HumanLayer). Closest pstack analog for explain-change: `teach`.
- `pr` (Matt Pocock / Sentry). Closest pstack analog: the opening-a-pr playbook.
- `bad-test-terminator`, `agent-readiness`, `ask-ravn` (analog: poteto-help).

**pstack features ravn-core lacks (gaps if you build on ravn-core alone):**

- **The router.** There is no `poteto-mode` equivalent that auto-selects a playbook and copies steps into a todo list, and no `worker.md` rule propagation to nested agents. `ask-ravn` only recommends.
- **Multi-agent orchestration skills:** `arena`, `swarm`, `interrogate`, and the autonomous-run, autopilot-full and autopilot-stack playbooks with `/loop` audit and stuck-agent replacement. Nor is there a per-role model routing config (`setup-pstack`) or a `poteto-agent` delegate wrapper.
- **Playbooks:** perf-issue, hillclimb, runtime/trace forensics, visual-parity, prototype, eval, multi-phase-plan, worktree-cleanup (with `worktree-audit.sh`), and the `watch-pr` stack watcher.
- **Principles not ported:** laziness-protocol, foundational-thinking, minimize-reader-load, outcome-oriented-execution, experience-first, exhaust-the-design-space, boundary-discipline, type-system-discipline (partly covered by typescript-best-practices), guard-the-context-window, never-block-on-the-human, encode-lessons-in-structure (spirit covered by learn-from-sessions), sequence-verifiable-units (folded into ship-this).
- **Utilities:** recall, ketchup, ketchup-video, bro, teach, in-your-own-words, reframe/sharpen (merged into promptify), unslop/technical-writing (Ravn has the separate `writing-intelligence:polish`), no-comments + Comment Sicko, no-prose, automate-me, correct, benchmark-checklist (partly covered by principle-explain-the-number), make-bot-ui.

**ravn-core features pstack lacks:** model-invocable triggering of every principle, a review-and-simplify specialist-review pipeline, cross-session and cross-harness retros (learn-from-sessions), web-qa, research, grilling, agent-readiness, bad-test-terminator, deprecate-and-migrate, Codex, OpenCode and Pi adapters, and the `skill-nudge` hook (in a sibling plugin).

### Implication for a reusable multi-agent setup

Both plugins can be installed side by side. Names differ by namespace (`pstack:` against `ravn-core:`). Ten principles plus how/why/blast-radius/show-me-your-work/statechart/figure-it-out/typescript-best-practices exist in both. Since ravn-core's copies auto-trigger and pstack's do not, duplicate behavior mostly shows up when `poteto-mode` routes. The parts worth taking from pstack are its orchestration layer: `poteto-mode` + `worker.md` + `poteto-agent`, arena/swarm/interrogate, the autopilot and shipping playbooks, setup-pstack, and correct/reflect. ravn-core already supplies most of the per-task principles and verification. Expect reduced value from arena and interrogate in Claude Code, because their Gemini seats fall back to the session model.

## Sources

- https://github.com/cursor/plugins/tree/main/pstack (README.md, LICENSE, plugin.json, skills/, agents/, docs/)
- https://github.com/cursor/plugins/blob/main/pstack/docs/harness/claude-code.md
- https://github.com/cursor/plugins/tree/main/harness/pstack/claude-code
- https://github.com/cursor/plugins/blob/main/.claude-plugin/marketplace.json
- https://github.com/ravnhq/ravn-core (local copy at ~/.claude/plugins/cache/ravn/ravn-core/0.31.0)
- https://flaviocopes.com/pstack/ (secondary)
- https://raw.githubusercontent.com/michael-denyer/pstack-claude/main/README.md (third-party port, from search results)

## 6. Installed and evaluated (2026-12-05)

### What's installed

- Marketplace `cursor-plugins` (`github: cursor/plugins`) and `pstack@cursor-plugins` **v0.15.51**, at **user scope** (`~/.claude/settings.json`). `claude plugin list` shows it enabled. The cache is `~/.claude/plugins/cache/cursor-plugins/pstack/0.15.51/`.
- **Project scope:** `/Users/ris/ai-adoption-learning/.claude/settings.json` (new file, not committed) declares the same marketplace in `extraKnownMarketplaces` and sets `enabledPlugins["pstack@cursor-plugins"]: true`.
- **Checks:** `claude plugin validate` passed. All 60 `SKILL.md` and both agent frontmatters parse as YAML, and each skill's `name` matches its folder. A live session listed `pstack:setup-pstack` right after install. Headless `claude -p` is **not logged in**, so the headless skill listing was skipped.
- **Important constraint:** 59 of the 60 skills set `disable-model-invocation: true`, so an agent **cannot call them through the Skill tool**. Only a typed slash command reaches them, or an agent that reads the file. For our subagents that means "Read `<plugin>/skills/<name>/SKILL.md` and follow it", the same way `poteto-agent` loads `poteto-mode`. `setup-pstack` is the only skill an agent can invoke.

### "potato"

No skill, alias or file in the repo contains "potato". It almost certainly refers to **`poteto-mode`**: "poteto" is Lauren Tan's handle and is pronounced "potato". `poteto-mode` is the router. It matches a task to one of 22 playbooks, copies the playbook's steps into the todo list, applies the principles index, and hands `worker.md` to every spawned agent. It triggers on "poteto" or `/pstack:poteto-mode <task>`. Related items: `poteto-help`, which answers "which pstack skill fits?", and the agent `poteto-agent`, the delegate wrapper.

### Skills (60)

Workflow and utility skills:
- architect: sketch types, signatures and modules before code, then stay in the loop.
- arena: N parallel candidates at one task; pick a base and graft in the best parts of the others.
- automate-me: capture the user's working style as a `-mode` skill.
- benchmark-checklist: vet a perf measurement before reporting it.
- blast-radius: find what a change breaks outside the diff and prove the fact it's safe because of.
- bro: restate the last message in plain language.
- correct: make repeated agent mistakes impossible (architecture, then types, then a lint, then a test).
- create-/maintain-formal-verification-skill: generate or refresh a project skill for formal verification.
- create-/maintain-verification-skill: generate or refresh a project skill that drives the app like a user.
- figure-it-out: design an auditable playbook for big or ambiguous work.
- how: code walkthrough, plus placement and ownership questions.
- in-your-own-words: restate the user's goal.
- interrogate: adversarial multi-model review.
- ketchup / ketchup-video: catch the user up on what changed, with a video option.
- make-bot-ui: build a bot or chat UI.
- no-comments: the Comment Sicko comment review, then fixes.
- no-prose: replace agent-facing prose with code, lints and tests.
- poteto-help: the pstack guide.
- poteto-mode: the router (see above).
- recall: rebuild recent working context.
- reflect: turn transcript learnings into skill edits.
- reframe / sharpen: improve a prompt (expert vocabulary / deeper scope).
- setup-pstack: choose models per role.
- show-me-your-work: TSV decision log.
- statechart: TLA+/Lean check drawn as Mermaid.
- swarm: fan out N workers and return one report.
- tdd: test-first, only when asked for or when the test is cheap.
- teach: explain a body of work (how + why).
- technical-writing: a layered docs standard.
- typescript-best-practices: TS rules.
- unslop: cut AI tells from prose.
- why: cited design rationale.

Principles (24, one rule each): attack-the-premise, boundary-discipline, build-the-lever, encode-lessons-in-structure, exhaust-the-design-space, experience-first, explain-the-number, fix-root-causes, foundational-thinking, guard-the-context-window, laziness-protocol, make-operations-idempotent, migrate-callers-then-delete-legacy-apis, minimize-reader-load, model-the-domain, never-block-on-the-human, outcome-oriented-execution, prove-it-works, redesign-from-first-principles, separate-before-serializing-shared-state, sequence-verifiable-units, subtract-before-you-add, test-behavior-not-implementation, type-system-discipline.

Agents: `poteto-agent` (delegate wrapper) and `comment-sicko` (read-only comment reviewer).

### Which skills each of our agents should use

Our agents can only use pstack skills by reading their files (see the constraint above). Where ravn-core has an equivalent that agents can invoke, keep using it.

| agent | step | pstack skill |
|---|---|---|
| builder | before coding | `poteto-mode` playbooks `feature.md` / `bug-fix.md` / `refactoring.md` as the step list; `architect` for new modules |
| builder | while building | `principle-laziness-protocol`, `principle-test-behavior-not-implementation`, `tdd` (bugs) |
| builder | before handoff | `blast-radius`, `no-comments`, then `poteto-mode/playbooks/opening-a-pr.md` |
| reviewer | review | `interrogate` alongside `ravn-core:review-and-simplify`; `principle-minimize-reader-load` |
| qa | verify | `create-verification-skill` once per project, then `maintain-verification-skill`; `principle-prove-it-works` |
| pm | tickets and roadmap | `principle-experience-first`, `sharpen` for ticket wording, `figure-it-out` for epics |
| client | none | it doesn't see code; at most `unslop` for complaint wording |
| orchestrator / lead | runs and retros | `poteto-mode` (`autonomous-run.md`, `autopilot-full.md`), `swarm`, `correct` + `reflect` after a run |
