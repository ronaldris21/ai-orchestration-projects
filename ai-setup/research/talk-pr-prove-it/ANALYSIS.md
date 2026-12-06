# Analysis: "Your PR Says the Tests Passed. Prove It." (Stephen and Cassandra Chin, AI Engineer 2026)

Written 2026-12-06. Source: `https://ai.engineer/talks/gbeuC0ud1p4-your-pr-says-tests-passed-prove-it.md` (transcript read; it has transcription errors, for example a database name). Their numbers come from their own benchmark (PR Bench) on their own product (Tracetoon, Relate graph database). Compared against `ai-setup/` PR template, CI record, reviewer and builder agents.

## Thesis
AI-written PRs are rejected less for bad code than for descriptions that claim things the evidence does not support. Build the evidence first from the developer's session traces, link rationale, code and checks with their sources, then draft, then have separate reviewers trace each sentence back to the evidence. One line from the slides: "Connect the evidence. Give the reviewer a useful story."

## Claims that hold up
- **The agent's own context is a weak source.** Compressed context drifts, so claims should come from recorded traces. Our builders paste `pnpm pipeline ci` output by hand, and Dex's analysis (#3) already flagged the author supplying their own proof.
- **A claim has a precise shape.** Which command, run where (working directory before a leading `cd`), at which SHA, in which order. Their example "tests passed" was unsupported because the type check and tests ran concurrently while the claim implied sequence.
- **Writer and cheaper reviewers.** A stronger model writes prose, cheaper models check claims against a brief and look for omissions. It matches our rule that author and verifier differ.
- **Graph traversal uses no model tokens**, and they report about half the tokens of their previous workflow.

## Claims that argue against this setup
- **Evidence is thin on code correctness.** The scores (about 74 to 76 and 82 to 86, +2 and +4) rate PR descriptions, not whether the code works, and the vendor wrote the benchmark.
- **A graph database and trace tool is a new dependency and account-level setup**, which our human-required rule makes expensive. Our evidence already lives in `.ai-setup/runs/ci-sha/<sha>.json`, which has SHA, branch, stage names, ok flags and timings.
- **Prose descriptions are their product; ours are a template** with a checklist. Most of the gain disappears if the Evidence block is machine-written instead of described.

## Changes (max 3)
| # | Change | Exact place | Existing tool | Token / quality effect |
|---|---|---|---|---|
| 1 | **Generate the PR Evidence block from the CI record.** `bin/ai-pr-evidence <sha>` prints stages, ok flags, timings, branch and head SHA from the record and refuses if the record SHA differs from the PR head or `ok` is false. The builder pastes that block unedited. Add stage order and cwd to the record | new `bin/ai-pr-evidence`; `templates/github/pull_request_template.md` ("Evidence"); `agents/builder.md` step 6; `scripts/pipeline.ts` record fields | existing CI record JSON, `jq` | Saves about 1-2k builder tokens per PR (no summarising) and the reviewer's re-check of "tests passed". Quality: the claim cannot be wrong about SHA or stage |
| 2 | **Claim check at review.** Reviewer step 2 first runs `ai-pr-evidence --check <PR>`, which diffs the PR body's Evidence block with the record and prints mismatches. Reviewer reads only mismatches | `agents/reviewer.md` step 2; same new script | `gh pr view --json body` | Zero model tokens; removes one common blocking-finding source ("criterion without evidence") before spending a review |

Not proposed: Relate, trace ingestion, cheap-reviewer panel (our fresh Sonnet reviewer is already independent), comic output.
