# Team and roles

Each workspace has one owner plus admins and members. Owners and admins invite people by link, change roles between admin and member, remove people, and rename the workspace. Members see the team list and settings read-only. The owner can't be demoted or removed, and nobody can change their own membership.

## Sub-features

- `team-list` shows every member with name, email and a role badge (`Owner`, `Admin`, `Member`), owner first, with `(you)` after the caller. Read-only.
- `team-invite` creates an invite link for an email and role, and lists it under `Pending invites`. **Mutating.**
- `team-revoke` revokes a pending invite. **Mutating.**
- `team-accept` lets someone join through `/invite/<token>`, either signing up or logging in first. **Mutating.**
- `team-role-change` switches a member between `Member` and `Admin`. **Mutating.**
- `team-remove` removes a member after a confirmation. Their next request loses access. **Mutating.**
- `team-member-view` shows a member the list without invite, role or remove controls. Read-only.
- `settings-rename` lets an owner or admin rename the workspace at `/settings`. Members see it read-only. **Mutating.**

## How to get to it (user POV)

- Sidebar → `Team` (`/team`).
- Sidebar → `Settings` (`/settings`), section `General`, `Workspace info`.
- An invite link `/invite/<token>`, opened by the invitee while signed out or signed in.

## Driving it with hg

Preconditions:

- Signed in as the owner of a workspace you may mutate: a fresh sign-up on a preview (`auth.md` → `auth-signup`), or a sandbox persona.
- For read-only checks on :3200, `pnpm -s hg login agency-owner` (Brightline) or `pnpm -s hg login admin` (Kestrel).

- **Members list (`team-list`).** Run `pnpm -s hg click --role link --name "Team" --then snapshot --aria --path docs/pr-shots/verify/team-roles/team-list.aria.yml --then screenshot --path docs/pr-shots/verify/team-roles/team-list.png`. This is read-only, so it runs in customer workspaces too. The snapshot has heading `Team` and one row per member with `Owner`, `Admin` or `Member`. Per `docs/personas.md`, Kestrel has 4 members with the founder as `Owner`.
- **Invite (`team-invite`).** On `/team`, run `pnpm -s hg fill --label "Add new member" --value "verify+m$R@sandbox.hourglass.test" --then click --role button --name "Invite"`. Then check from a fresh call: `pnpm -s hg snapshot --aria --path docs/pr-shots/verify/team-roles/team-invite-after.aria.yml`. Under `Pending invites`, the snapshot lists the email with `Member` and a `/invite/…` code. Redact the token before you commit (SKILL.md → Evidence). Checked on `cffdc88`.
- **Revoke (`team-revoke`).** With exactly one pending invite, run `pnpm -s hg click --role button --name "Revoke"`. A fresh-call snapshot no longer has the row.
- **Rename workspace (`settings-rename`).** Run `pnpm -s hg click --role link --name "Settings" --then click --role button --name "Edit" --then fill --label "Workspace name" --value "Verify $R Renamed" --submit`. A fresh call's JSON has `workspace: "Verify <R> Renamed"`, because the top bar changed too. Checked on `cffdc88`.
- **Member view (`team-member-view`).** On :3200, run `pnpm -s hg login requester --then click --role link --name "Team" --then snapshot --aria`. The snapshot has no `Add new member` field, no `Role for …` select and no `Remove …` button. `Settings` reads `Only owners and admins can change workspace settings.`
- **Not drivable with `hg` at `cffdc88`:**
  - `team-accept`: the invitee must open `/invite/<token>`, and there's no `goto`.
  - `team-role-change` and inviting as `Admin`: both need a `<select>`.
  - `team-remove`: it needs a `confirm()` dialog.
  - A member view on a preview: it needs an accepted invite.

  Report these as not driven.

## Gotchas

- An invite link is a bearer secret for that workspace. Keep it out of `RUN.md`, the ticket and the PR, and redact the token as `/invite/<token>` in committed snapshots. Don't commit a screenshot of `/team` while an invite is pending.
- Clicking `Invite` returns before the server answers, so a snapshot in the same call can miss the new invite link. The fresh-call snapshot of `Pending invites` is the proof.
- Several pending invites mean several `Revoke` buttons, and `click` then fails with `N visible elements match button named "Revoke"`. Revoke on a workspace with one invite.
- The invite is bound to its email. Accepting while signed in as anyone else fails with `This invite was sent to a different email address. Log in as that address to accept it.`
- Used, revoked and expired links (7 days) show `Invite not available`.
- To hold the owner and a member at once, give each a run ID, such as `HG_RUN=clk33-owner` and `HG_RUN=clk33-member`.
- `Remove <name>` opens a browser `confirm()`. `hg` doesn't accept dialogs, and Playwright dismisses them by default, so the click does nothing. Don't read that as a bug.
- The owner row and your own row have no controls, so the server's rules about changing the owner or yourself can't be reached from the UI. A crafted server-action call is a security-persona journey, sandboxes only.
- Inviting an existing member fails with `That person is already a member of this workspace.`
- In customer workspaces on :3200, `Invite`, `Revoke`, `Edit` and `Save` are mutating buttons, and the guard refuses them with `customer workspace`. The `fill` before them passes the guard because it has no `--submit`. Only `team-list` and `team-member-view` run there.
