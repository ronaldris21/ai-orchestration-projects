---
id: CLK-3
title: Sign up, log in, workspaces and roles
status: ready
type: feature
sev:
priority: 1
milestone: M0
assignee:
branch:
source: kickoff
---

## Story
As a new customer, I want to sign up with email and password and get my own workspace, so that my team's time is private to us.

## Acceptance criteria
- [ ] better-auth with email + password, Drizzle adapter, sessions in Postgres, httpOnly + SameSite cookies. Pages: sign up, log in, log out, and a minimal profile with name and time zone.
- [ ] Sign up creates a workspace (the name is asked at sign-up) with the user as `owner`. Tables: `workspaces`, `workspace_members` (role: owner | admin | member). An active-workspace switcher appears if the user belongs to several.
- [ ] Every app route except auth pages and `/api/health` requires a session. `src/server/context.ts` gives server code `{user, workspace, role}` from the session only, never from client input.
- [ ] Team page: the owner or an admin can invite a member by email (for now, an invite link shown in the UI; no email sending), change roles, and remove members. Members can't reach these actions, enforced on the server.
- [ ] Tests: unit for role checks; integration proving a user can't read another workspace's members (IDOR); e2e for sign up → workspace → log out → log in.
- [ ] Login rate-limited (e.g. 10 attempts per 15 min per IP + email). Generic errors that don't reveal whether an email exists.

## Notes
Depends on CLK-1. Can run in parallel with CLK-2 (different files).

## Log
- 2026-12-05 21:55 · orchestrator · created at kickoff.
