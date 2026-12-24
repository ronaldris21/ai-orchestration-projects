# Security: threat model

One row per threat, with the control that stops it and the test that fails if the control is removed. Add a row when a ticket adds or changes a trust boundary.

## Role changes and member removal (CLK-190)

Rule (`memberChangeDenied` in `src/server/roles.ts`, one function for the server and the Team page): only the owner changes or removes admins. Admins change and remove members, and may step down or leave themselves. Nobody changes or removes the owner, and nobody grants ownership.

| area | threat | control | test |
|---|---|---|---|
| role change, removal | An admin demotes or removes a peer admin by a crafted request, with no UI involved | `admin_peer` from `memberChangeDenied`, evaluated on the server | `tests/integration/team.test.ts` role matrix (admin × other admin); `src/server/roles.test.ts` |
| role change, removal | A newly promoted admin removes the admin who promoted them | Same rule: an admin never acts on an admin | role matrix |
| role change, removal | An admin or the owner changes or removes the owner | `owner_protected`; the owner can't act on themselves either, so a workspace always keeps its owner | role matrix |
| role change | An owner or admin grants `owner` or an unknown role | `invalid_role` (a member gets `forbidden` first) | `tests/integration/team.test.ts` "refuses to grant ownership or an unknown role"; `src/server/roles.test.ts` |
| role change, removal | A member acts on anyone, themselves included | `forbidden` | role matrix |
| role change, removal | Race: the owner promotes a member to admin while an admin removes that member | The change reads both roles from rows locked `FOR UPDATE` in the same transaction as the write, so the admin's request waits and then sees `admin` | race test in `team.test.ts` |
| role change, removal | Stale actor: the owner demotes an admin while that admin's request is in flight | The actor's role is re-read from the locked row, not taken from the session | race test in `team.test.ts` |
| role change, removal | Two crossing changes deadlock | Both rows are locked in one statement ordered by `user_id` | lock-order test in `team.test.ts` (fails without the `ORDER BY`) |
| role change, removal | A target in another workspace, or an unknown id | Every statement filters by the caller's workspace id; the answer is `not_found` | IDOR test in `team.test.ts` |
| Team page | The page shows controls the server refuses, or hides ones it allows | The page derives its controls from `memberActionsFor`, which calls `memberChangeDenied` | `roles.test.ts`; `tests/e2e/team.spec.ts` |

Accepted: an admin can still invite admins and promote members to admin. The audit trail of role changes is CLK-191.

## Workspace settings (CLK-352)

Rule: a change to rates, the currency or the workspace name is judged by the role the caller holds when it is saved, read by `changeSettings` in `src/server/current-role.ts`. Refused, it writes nothing and answers with the sentence a member gets.

| area | threat | control | test |
|---|---|---|---|
| rates, currency, name | The caller is demoted or removed while the change waits for the workspace | The role is read from the caller's membership row after the workspace row is locked | `tests/integration/settings-role.test.ts` "a change that waited for the workspace" |
| rates, currency, name | A role change is not committed yet when the role is read | The row is read `for share`, so the read waits for it | `settings-role.test.ts` "a demotion that is not committed yet is waited for" |
| rates, currency, name | A role change starts after the role was read | It waits for the lock, so the settings change counts as made first | `settings-role.test.ts` "a demotion waits for a change that was already allowed" |
| rates, currency, name | A role the caller holds in another workspace counts here | The membership row is filtered by the workspace | `settings-role.test.ts` "a role held in another workspace does not count" |
| a person's rate | It crosses a role change on the same two people and they deadlock | Both membership rows are locked in one statement ordered by `user_id` | `settings-role.test.ts` "in user_id order" (both directions) |
| any change | A new function trusts the role read at the start of the request | It fails the unit check unless listed with its reason | `tests/unit/current-role.test.ts` |
