# Persona logins

Client agents log in to the app (production :3200, testing :3100) as these users. Every login shares one password: `PERSONA_PASSWORD` in the gitignored `projects/hourglass/.env.personas`. `pnpm personas:init` creates the file if it's missing. Never write the value in a doc, ticket, complaint or chat.

**Status:** planned. The logins exist once CLK-18 (`pnpm db:seed:customers`) has been deployed. In development, `pnpm db:seed` (CLK-17) creates the first four rows (Brightline Studio, Nomad Dev, Kestrel Accounting) plus a Demo Co workspace (`demo@hourglass.test`); the twins and sandboxes come with CLK-18. CLK-18 keeps this table true.

| Persona file | Email | Workspace | Role | What's there |
|---|---|---|---|---|
| `.ai-setup/personas/agency-owner.md` | `owner@brightline.test` | Brightline Studio | owner | 5 people, 4 clients, 8 billable projects, 6 weeks of history |
| `ai-setup/personas/requester.md` | `requester@brightline.test` | Brightline Studio | member | sees only their own time; good for testing the member view |
| `.ai-setup/personas/freelancer.md` | `dev@nomad.test` | Nomad Dev | owner | solo, 4 clients, long timer days, a week tracked from another time zone, 8 weeks |
| `ai-setup/personas/admin.md` | `admin@kestrel.test` | Kestrel Accounting | admin | 4 people (the owner is a founder without a login), about 10 bookkeeping clients, 6 weeks |
| `.ai-setup/personas/agency-owner.md` (twin) | `agency-owner@sandbox.hourglass.test` | Studio Twin | owner | same shape as Brightline (5 people, 4 clients, 8 projects), 2 weeks; where the agency owner's write steps run |
| `ai-setup/personas/requester.md` (twin) | `requester@sandbox.hourglass.test` | Studio Twin | member | the requester's write steps |
| `.ai-setup/personas/freelancer.md` (twin) | `freelancer@sandbox.hourglass.test` | Freelance Twin | owner | same shape as Nomad Dev (solo, 4 clients, long days, one Lisbon week), 2 weeks |
| `ai-setup/personas/admin.md` (twin) | `admin@sandbox.hourglass.test` | Accounting Twin | admin | same shape as Kestrel (founder owner without a login, 2 members without logins, about 10 clients), 2 weeks |
| `ai-setup/personas/power-user.md` | `power@sandbox.hourglass.test` | Power User Sandbox | owner | about 1,500 entries over 12 weeks, for list and report performance |
| `ai-setup/personas/breaker.md` | `breaker@sandbox.hourglass.test` | Breaker Sandbox | owner | 2 weeks of data; safe to break |
| `ai-setup/personas/newcomer.md` | `newcomer@sandbox.hourglass.test` | Newcomer | owner | empty workspace (first-run experience). Newcomers may also sign up fresh |
| `ai-setup/personas/security.md` | `security-a@sandbox.hourglass.test` | Sandbox Alpha | owner | small data set |
| `ai-setup/personas/security.md` | `security-b@sandbox.hourglass.test` | Sandbox Beta | owner | second workspace for IDOR tests against Alpha |

## Rules for client agents
- **Customer workspaces** (Brightline Studio, Nomad Dev, Kestrel Accounting) hold customer data and are **look-only** for agents: navigate and read, never create, edit, start or delete. Every write step runs in the persona's **twin** workspace (Studio Twin, Freelance Twin, Accounting Twin), which has the same shape of data. `pnpm hg` refuses mutating commands in the three customer workspaces. Twin names never contain a customer's name, so the guard can't confuse them.
- **Sandboxes** are where breaker, security and power-user testing happens. Security testing stays inside Sandbox Alpha and Sandbox Beta.
- Need a second account (e.g. a member, to check permissions)? Invite one from your workspace's Team page. On testing (:3100) use an address like `<persona>+<n>@sandbox.hourglass.test`. Production (:3200) refuses `.test` addresses (CLK-125), so there use `<persona>+<n>@example.com`.
