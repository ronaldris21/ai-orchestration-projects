# Persona logins

Client agents log in to the app (production :3200, testing :3100) as these users. Every login shares one password: `PERSONA_PASSWORD` in the gitignored `projects/clockify/.env.personas`. `pnpm personas:init` creates the file if it's missing. Never write the value in a doc, ticket, complaint or chat.

**Status:** planned. The logins exist once CLK-18 (`pnpm db:seed:customers`) has been deployed. In development, `pnpm db:seed` (CLK-17) creates them too. CLK-18 keeps this table true.

| Persona file | Email | Workspace | Role | What's there |
|---|---|---|---|---|
| `.ai-setup/personas/agency-owner.md` | `owner@brightline.test` | Brightline Studio | owner | 5 people, 4 clients, 8 billable projects, 6 weeks of history |
| `ai-setup/personas/requester.md` | `requester@brightline.test` | Brightline Studio | member | sees only their own time; good for testing the member view |
| `.ai-setup/personas/freelancer.md` | `dev@nomad.test` | Nomad Dev | owner | solo, 4 clients, long timer days, a week tracked from another time zone, 8 weeks |
| `ai-setup/personas/admin.md` | `admin@kestrel.test` | Kestrel Accounting | admin | 4 people (the owner is a founder without a login), about 10 bookkeeping clients, 6 weeks |
| `ai-setup/personas/power-user.md` | `power@sandbox.hourglass.test` | Power User Sandbox | owner | about 1,500 entries over 12 weeks, for list and report performance |
| `ai-setup/personas/breaker.md` | `breaker@sandbox.hourglass.test` | Breaker Sandbox | owner | 2 weeks of data; safe to break |
| `ai-setup/personas/newcomer.md` | `newcomer@sandbox.hourglass.test` | Newcomer | owner | empty workspace (first-run experience). Newcomers may also sign up fresh |
| `ai-setup/personas/security.md` | `security-a@sandbox.hourglass.test` | Sandbox Alpha | owner | small data set |
| `ai-setup/personas/security.md` | `security-b@sandbox.hourglass.test` | Sandbox Beta | owner | second workspace for IDOR tests against Alpha |

## Rules for client agents
- **Customer workspaces** (Brightline, Nomad, Kestrel) hold customer data. Use them the way that customer would. Leave destructive and abuse testing to the sandboxes.
- **Sandboxes** are where breaker, security and power-user testing happens. Security testing stays inside Sandbox Alpha and Sandbox Beta.
- Need a second account (e.g. a member, to check permissions)? Invite one from your workspace's Team page with an address like `<persona>+<n>@sandbox.hourglass.test`.
