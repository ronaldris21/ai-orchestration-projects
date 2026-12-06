# Team rules

Every agent on an ai-setup team reads this file before doing anything else: orchestrator, pm, builder, reviewer, qa, client, and any subagent they spawn. When you spawn an agent, the first line of its brief is `Read <absolute path of this file> before anything else.`

## The bus is GitHub

All durable state lives in GitHub, so any agent can die and a fresh one can resume from the issue and PR history alone.

- **One ticket = one GitHub issue = one branch = one PR.** Branch: `t/<issue>-<slug>`. The PR body contains `Closes #<issue>`.
- **Status labels** (exactly one per open issue):

  | label | meaning | who sets it |
  |---|---|---|
  | `status:ready` | specified, unclaimed | orchestrator |
  | `status:in-progress` | a builder owns it | builder, when claiming |
  | `status:in-review` | PR open, waiting on reviewer + qa | builder |
  | `status:changes-requested` | reviewer or qa found blocking issues | reviewer / qa |
  | `status:verified` | review approved and qa passed on the current head | qa |

- **Claim** an issue by setting `status:in-progress` and commenting `claimed by <your session name>`. Before claiming, re-read the issue. If another agent claimed it within the last 2 hours, pick a different one.
- **Bugs and security**: `type:bug` / `type:security` plus a severity label `sev:1` (data loss, security hole, core flow broken), `sev:2` (feature broken) or `sev:3` (cosmetic). `sev:1` is worked first.
- **Clients never file issues directly.** They write to the complaints inbox (`rules/COMPLAINTS.md`) and the PM turns complaints into issues.
- **Report on the issue or PR.** Each status change gets a one-paragraph comment: what changed, the evidence (test output, screenshot path, preview URL), and what's next.

## The bar

- Done means **proven on the real artifact**: the test ran, the page rendered, the API returned the value. Paste the evidence into the PR. "Should work" is not evidence. Apply `ravn-core:principle-prove-it-works`.
- Each PR implements one ticket's acceptance criteria and nothing else. Unrelated cleanups get their own ticket.
- Keep the build green: `typecheck`, `lint`, `test`, and `test:e2e` for UI work pass before you set `status:in-review`.
- The agent that wrote the code never approves or verifies it.

## Never block on the human

Work that only the user can do: creating accounts, passwords, verification codes, OAuth consent, payments, API keys, approving a deploy to production, or anything irreversible outside the repo.

1. Do everything up to that step, so the user's part is a single action.
2. Add the `needs-human` label to the issue and comment exactly what they must do, with links. Include the "why" in one line.
3. Notify: call the `PushNotification` tool if you have it, otherwise run `"${AI_SETUP_ROOT}/bin/ai-notify" "<title>" "<one-line ask>"`.
4. Continue with other work. Never wait idle. Never type credentials, card numbers or codes yourself, even when you can see them.

## Handoffs

- Before you stop with work unfinished, commit it as `wip:` on your branch and leave a resume comment on the issue (`ravn-core:pause-safely`).
- To resume someone's work, start from the issue, PR and branch (`ravn-core:session-pickup`).

## PR format

- Title: conventional commit (`feat: kanban drag-and-drop`).
- Body: what changed and why (2–4 lines), `Closes #N`, an **Evidence** section (commands run and their output, screenshots, preview URL), and **Risks** (what could break, or "none found" plus how you checked).
- No attribution footers.
