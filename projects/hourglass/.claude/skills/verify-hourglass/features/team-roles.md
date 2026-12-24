# Team and roles

Each workspace has one owner plus admins and members. Owners and admins invite people by link, change roles between admin and member, remove people, and rename the workspace. Only the owner changes or removes admins: admins act on members, and may step down or leave themselves. Members see the team list and settings read-only. The owner can't be demoted or removed.

## Sub-features

- `team-list` shows every member with name, email and a role badge (`Owner`, `Admin`, `Member`), owner first, with `(you)` after the caller. Read-only.
- `team-invite` creates an invite link for an email and role, and lists it under `Pending invites`. **Mutating.**
- `team-revoke` revokes a pending invite. **Mutating.**
- `team-keep` shows a pending invite whose sender may no longer invite as `Not valid. Sent by <name>, who can no longer invite people.` (or `We don’t know who sent it.`). `Keep invite` makes the caller its sender, and the link already sent works again. **Mutating.** The `Remove …`, `Step down` and `Leave` dialogs say how many pending invites stop working.
- `team-accept` lets someone join through `/invite/<token>`, either signing up or logging in first. **Mutating.**
- `team-role-change` switches a member between `Member` and `Admin`. **Mutating.**
- `team-remove` removes a member after a confirmation. Their next request loses access. **Mutating.**
- `team-admin-self` (as an admin, on their own row) `Step down to member` and `Leave workspace`, each behind a confirmation (`Step down to member?`, `Leave <workspace>?`). An admin sees no Role or Remove control on another admin's row, and the page says `Only the owner can change or remove admins.` **Mutating.**
- `team-member-view` shows a member the list without invite, role or remove controls. Read-only.
- `settings-rename` lets an owner or admin rename the workspace at `/settings`. Members see it read-only. **Mutating.**
- `settings-rate` lets an owner or admin add, change and remove default hourly rates under `Billing` on the same page. A member's page has no `Billing`. **Mutating.**
- `settings-currency` lets an owner or admin change the workspace currency under `Billing` (`Currency`, `Update currency`). A change that stops or brings back rates asks first. A member's page has no control for it. **Mutating.**

## How to get to it (user POV)

- Sidebar → `Team` (`/team`).
- Sidebar → `Settings` (`/settings`), section `General`, `Workspace info`.
- An invite link `/invite/<token>`, opened by the invitee while signed out or signed in.

## Driving it with hg

Preconditions:

- `HG_RUN` is set to your agent name (`../SKILL.md` → Launch). Recipes marked **writes** or **login** exit 2 without it. The `member` session below lives in the same run (`<run>.member.json`).
- Signed in as the owner of a workspace you may mutate: a fresh sign-up on a preview (`auth.md` → `auth-signup`), or a sandbox persona on :3100.
- For read-only checks on :3200, `pnpm -s hg login agency-owner` (Brightline), `login admin` (Kestrel) or `login requester` (a Brightline member).
- `R` as in `auth.md`, and `T=docs/pr-shots/verify/team-roles`.

Every command below ran on a preview of CLK-34 `7c21884` merged with CLK-11. The outputs are in `docs/pr-shots/verify/team-roles/RUN-hg.md`.

- **Members list (`team-list`).** Run `pnpm -s hg goto /team --then snapshot --aria --path $T/team-list.aria.yml`. This is read-only, so it runs in customer workspaces too. The snapshot has heading `Team` and one row per member, with `Owner`, `Admin` or `Member`.
- **Invite (`team-invite`, writes).** Run `pnpm -s hg goto /team --then fill --label "Add new member" --value "verify+m$R@sandbox.hourglass.test" --then click --role button --name "Invite" --then snapshot --aria`. The `aria` field has `Pending invites`, with the email, `Member` and a `/invite/<token>` code. Take the token out of the JSON into a shell variable without printing it. Redact it in any file you keep (SKILL.md → Evidence). To invite an admin, add `--then select --label "Role" --option admin` before the `Invite` click.
- **Accept as a new user (`team-accept`, writes).** In a second session, run `pnpm -s hg goto "/invite/$TOKEN" --session member --then click --role link --name "Create an account to join" --then fill --label "Your name" --value "Verify Member" --then fill --label "Password" --value "$PW" --then click --role button --name "Create account" --then click --role button --name "Accept invite" --then screenshot --path $T/team-accept-after.png`. The last `url` ends in `/tracker`, and `workspace` is the owner's workspace.
- **Member view (`team-member-view`, login).** Run `pnpm -s hg goto /team --session member --then snapshot --aria --path $T/team-member-view.aria.yml`. The snapshot has no `Add new member`, no `Role for …` and no `Remove …`. On :3200, use `pnpm -s hg login requester --then goto /team --then snapshot --aria`.
- **Change role (`team-role-change`, writes).** As the owner, run `pnpm -s hg goto /team --then select --label "Role for Verify Member" --option admin --then click --role button --name "Save" --then snapshot --aria --path $T/team-role-change-after.aria.yml`. The member's row has the cell `Admin`.
- **Remove (`team-remove`, writes).** Run `pnpm -s hg click --role button --name "Remove Verify Member" --then confirm --then snapshot --aria --path $T/team-remove-after.aria.yml`. The click's JSON has `dialog: {type: "confirm", message: "Remove Verify Member from this workspace?", accepted: true}`, and the row is gone. Then run `pnpm -s hg reload --session member`. The member's `url` ends in `/welcome`, because they had no other workspace.
- **Revoke (`team-revoke`, writes).** With exactly one pending invite, run `pnpm -s hg goto /team --then click --role button --name "Revoke" --then snapshot --aria`. The row is gone from `Pending invites`. *This step hasn't been run.*
- **Rename workspace (`settings-rename`, writes).** Run `pnpm -s hg goto /settings --then click --role button --name "Edit" --then fill --label "Workspace name" --value "Verify $R Renamed" --submit --then screenshot --path $T/settings-rename-after.png`. The JSON's `workspace` is the new name, because the top bar changed too. As a member, `/settings` reads `Only owners and admins can change workspace settings.`

## Gotchas

- An invite link is a bearer secret for that workspace. Keep it out of `RUN.md`, the ticket and the PR. Redact it as `/invite/<token>` in committed snapshots, and don't commit a screenshot of `/team` while an invite is pending. On a preview, the token dies with the database at cleanup, but redact it anyway.
- Since CLK-43 (on `dev`), the row's `Role for …` select and the badge agree after `Save`. On older builds the select fell back to `Member` while the badge read `Admin`; treat the badge as the truth there.
- Several pending invites mean several `Revoke` buttons, and `click` then fails with `N visible elements match button named "Revoke"`.
- `Remove …` opens a browser `confirm()`. Without `--then confirm`, `hg` dismisses it and reports `dialog.accepted: false`, and nothing is removed.
- The invite is bound to its email. Accepting while signed in as anyone else fails with `This invite was sent to a different email address. Log in as that address to accept it.`
- Used, revoked and expired links (7 days) show `Invite not available`, and so does a link that is not valid because of its sender. Joining, or being removed, ends the address's other invites to that workspace.
- The owner row has no controls, and a peer admin's row has none for an admin, so the server's rules about changing the owner or a peer admin can't be reached from the UI. An admin's own row has only `Step down to member` and `Leave workspace`. A crafted server-action call is a security-persona journey, sandboxes only.
- Inviting an existing member fails with `That person is already a member of this workspace.`
- On :3200, `Invite`, `Revoke`, `Save`, `Remove …`, `Edit`, every `fill` and every `select` are refused with `production (:3200) is read-only for hg`. Only `team-list` and `team-member-view` run there. In a customer-named workspace on a preview or :3100, the same steps fail with `customer workspace`.
- `/invite/<token>` has no workspace header, so the guard reads its heading, `Join <workspace>`. If the workspace name contains `Brightline`, `Nomad` or `Kestrel`, then `Accept invite` fails with `customer workspace`, on any port. Name test workspaces so they avoid those words.
