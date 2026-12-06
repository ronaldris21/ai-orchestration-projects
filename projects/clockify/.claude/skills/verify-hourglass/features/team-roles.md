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

- Signed in as the owner of a workspace you may mutate: a fresh sign-up on a preview, or a sandbox persona.
- For read-only checks on :3200, `owner@brightline.test` or `admin@kestrel.test`.

- **Members list (`team-list`).** Click the sidebar link with `pnpm -s hg click --role link --name "Team"`. In a customer workspace, read it with `snapshot` after `login` lands you there. The heading is `Team`, and the Members table has one row per member with a role badge. Kestrel shows 4 members with the founder as `Owner`.
- **Invite (`team-invite`).** Run `pnpm -s hg fill --label "Add new member" --value "verify+m<run>@sandbox.hourglass.test"`, then `pnpm -s hg click --role button --name "Invite"`. A status appears with a link ending in `/invite/<token>`, and `Pending invites` lists the email with a `Member` badge.
- **Revoke (`team-revoke`).** In the invite's row under `Pending invites`, run `pnpm -s hg click --role button --name "Revoke"`. The row disappears.
- **Accept as a new user (`team-accept`).** As the invitee, signed out, open the link. The heading reads `Join <workspace>`. Run `pnpm -s hg click --role link --name "Create an account to join"`, fill `Your name` and `Password` (the email is prefilled and read-only), click `Create account`, then click `Accept invite`. The URL ends in `/tracker`, and the top bar shows the invited workspace.
- **Change role (`team-role-change`).** As the owner, on the member's row, change the select labeled `Role for <name>` to `Admin`, then run `pnpm -s hg click --role button --name "Save"`. The row's badge reads `Admin`.
- **Remove (`team-remove`).** Run `pnpm -s hg click --role button --name "Remove <name>"` and accept the browser confirmation `Remove <name> from this workspace?`. The row disappears. The removed user's next page load sends them to another workspace, or to `/welcome` if they have none.
- **Member view (`team-member-view`).** As a member, open `Team`. `Add new member`, the `Role for …` selects and the `Remove …` buttons are absent.
- **Rename workspace (`settings-rename`).** Click the sidebar link `Settings`, then run `pnpm -s hg click --role button --name "Edit"`, `pnpm -s hg fill --label "Workspace name" --value "Verify Renamed <run>"` and `pnpm -s hg click --role button --name "Save"`. The settings card and the top bar both show the new name. As a member, the page reads `Only owners and admins can change workspace settings.`
- **Proof.** Capture `team-list`, the invite status with its link, and the list after each change: `pnpm -s hg screenshot docs/pr-shots/verify/team-roles/<id>-<step>.png` plus a matching `snapshot --aria`.

## Gotchas

- An invite link is a bearer secret for that workspace. Keep it out of `RUN.md`, the ticket and the PR. Redact the token as `/invite/<token>`.
- The invite is bound to its email. Accepting while signed in as anyone else fails with `This invite was sent to a different email address. Log in as that address to accept it.`
- Used, revoked and expired links (7 days) show `Invite not available`.
- `hg` keeps one session per profile. The accept, member-view and remove-then-retry journeys need a second signed-in user at the same time as the owner. The first `hg` can't hold two sessions, so log out and in between steps, or report the step as not driven.
- `Role for <name>` and the invite form's `Role` are native `<select>` elements. Without an `hg select` command, `team-role-change` and inviting as `Admin` are not drivable. The default role, `Member`, is.
- `Remove <name>` opens a browser `confirm()`. `hg` must accept dialogs for that step to work. If the row is still there, the dialog was dismissed.
- The owner row and your own row have no controls, so the server's rules about changing the owner or yourself can't be reached from the UI. A crafted server-action call is a security-persona journey, sandboxes only.
- Inviting an existing member fails with `That person is already a member of this workspace.`
- On :3200, every step in this file except `team-list` and `team-member-view` is mutating. Customer workspaces get read-only checks only. Invite tests use the agency-owner's `<persona>+<n>@sandbox.hourglass.test` addresses in a sandbox (`docs/personas.md`).
