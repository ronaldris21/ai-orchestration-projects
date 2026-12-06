# Analysis: "How to Ship Millions of Lines of Agent-Written Code" (Jarred Sumner, Anthropic, AI Engineer 2026)

Written 2026-12-06. Source: `https://ai.engineer/talks/TvsF67C2F54-ship-millions-lines-agent-written-code.md` (transcript read; slide text partly illegible, captions misspell names). Compared against `ai-setup/` rules, agents and bin scripts.

## Thesis
Agents can write millions of lines only as fast as you can verify them, so design for verifiability first. Bun moved JavaScript compilation to an ahead-of-time (AOT) build and rewrote the compiler five times in about 46 days (+14.7M/-10.2M lines). That was safe because pre-existing test suites (Claude Code 560k tests, Test262, WebKit, Node.js) held expectations the agents could not edit. He kept the language that kept those tests valid.

## Claims that hold up
- **Expectations the author did not write.** Tests that predate the change are the oracle. This is our "the author never verifies" rule (TEAM.md, The bar) applied to tests.
- **Disagreement points at a program.** Running one program three ways (JIT, AOT typed, AOT untyped) and diffing results found 11 mismatches in 62,858 tests, and each mismatch is a concrete lead. A diff of outcomes costs no model tokens.
- **Batch, then one build, then fix.** 140 agents wrote in parallel, then one integration build ran. Matches our merge frontier and merge-first rules.
- **Fooling yourself.** One line: "it's really easy to fool yourself that it's finding bugs when it's not finding bugs." His `--trim` check matched property names as text and over-kept code. Our analog: a check that passes for the wrong reason (CLK lint class `lint-misses-dynamic-import`).
- **Mis-sized plans.** Claude proposed about 7,600 plan files; he rejected even 1,500. Supports the 400-line plan and diff budgets.
- **Hourly scorecard** with previous and current values side by side makes regressions visible. We have `log.tsv` and the ratchet, but no side-by-side.

## Claims that argue against this setup
- **Oracle exists only for rewrites.** Bun had equivalence to a reference; a product like Clockify adds new behavior, so there is no JIT to diff against. Differential checks apply to refactors, migrations and the deploy rehearsal, not feature tickets.
- **Tests are written by the builder here.** builder.md step 4 has the builder write the tests for its own criteria. Sumner's safety came from tests the agent could not touch. Today nothing stops a builder from editing an old assertion to go green (Form3's talk says models do exactly this).
- **Scale mismatch.** 28,547 agents and fuzzers (49M programs) are out of scope; copying the fuzz idea would cost tokens for little signal on CRUD code.

## Changes (max 3)
| # | Change | Exact place | Existing tool | Token / quality effect |
|---|---|---|---|---|
| 1 | **Frozen assertions.** A script lists modified or deleted lines of existing test files (`git diff -U0 --diff-filter=M origin/dev...HEAD -- '*.test.*' 'e2e/'`, ignoring added lines) and exits 1 when assertions were weakened or removed without `test-change:` in the ticket log. Run by the orchestrator beside `ai-risk --diff` before merge | new `bin/ai-test-edits`; `skills/orchestrate/SKILL.md` step 2 (before merge line); `rules/TEAM.md` → The bar (one sentence) | git diff + `ai-risk` pattern | Zero model tokens. Stops the builder from grading itself by editing the oracle; reviewer reads only the flagged lines |
| 2 | **Result-set diff between releases.** Save per-test pass/fail names with each CI record; QA's regression step compares the release record with the previous one: tests that went pass→fail, or vanished, are listed by name | `agents/qa.md` step 4 (regression pass); `scripts/pipeline.ts` CI record (`.ai-setup/runs/ci-sha/<sha>.json`) | existing CI record + Vitest/Playwright JSON reporters | About 500 tokens per release for QA to read a list instead of triaging a log. Catches silently deleted or skipped tests |

Deliberately not proposed: fuzzing, an hourly scorecard (the retro and ratchet already report), a language or architecture change.
