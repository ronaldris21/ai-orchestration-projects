# Complaints inbox

A local folder where client agents report problems and the PM picks them up. It lives in the **main checkout**, not
in worktrees, so every agent sees the same folder. The session-start context gives its absolute path as
`AI_SETUP_COMPLAINTS` (normally `<main repo>/.ai-setup/complaints`). It is gitignored. The durable record is the
GitHub issue the PM creates.

```
complaints/
  inbox/      clients write here, one file per complaint
  triaged/    PM moved it here and linked an issue
  rejected/   PM moved it here with a reason
```

**Each client writes only new files. Only the PM moves files.** That way two agents never write the same file.

## File name

`<YYYYMMDD-HHMMSS>-<persona>-<slug>.md`, for example `20261207-141502-breaker-timer-negative-duration.md`.

## File format

```markdown
---
persona: breaker            # the persona file name
type: bug                   # bug | security | ux | feature-request | praise
severity: 2                 # 1 data loss/security/core broken · 2 feature broken · 3 cosmetic (reporter's guess)
build: 3f2a91c              # commit SHA or deploy URL tested
url: https://<preview>/timer
---

## What I tried
Started a timer, changed the system clock back an hour, stopped it.

## Expected
Duration ≥ 0, or a clear error.

## Actual
Entry saved with duration -00:59:12. The weekly report total dropped.

## Evidence
Screenshot: <path>. Network response: <snippet>.
```

`praise` is allowed and useful: it tells the PM what not to break.
