# Security: threat model

One row per threat, with the control that stops it and the test that fails if the control is removed. Add a row when a ticket adds or changes a trust boundary.

## How we know who you are

**The browser holds a key, not an identity.** The session cookie is a random value with a signature (HMAC with `BETTER_AUTH_SECRET`). A page, server action or route handler that needs to know who is calling asks `getSession()`, mostly through `getContext()`: better-auth checks the signature, then looks the value up in the `session` table and refuses one that is not there or has expired. `getContext()` then reads the workspace and the **role from the database** (`resolveMembership`). The session row notes which workspace is active, and that counts only while you are a member of it. Once you are signed in, your user id and your role are never taken from anything else the browser sends. For sign-in, `src/proxy.ts` only looks whether a session cookie is there, to choose a page; that grants nothing.

**Why this is at least as strong as a verified JWT.** A JWT is a statement the browser carries, believed until it expires. Ours is asked of the database again each time:

| | verified JWT | our session |
|---|---|---|
| forging | needs the signing key | needs the secret **and** a value that is in the table |
| log out, password change | the token stays good until it expires, or needs a list of withdrawn tokens | the session row is gone, so the next request with it is refused |
| role change, removal from a workspace | the token keeps the old role until it expires | the role is read again, so the next request gets the new one, or none |
| a mistake in checking | decoding instead of verifying lets anybody in | the cookie carries no claims to decode |
| cost | no query | a few indexed queries on each signed-in request: the session, its user, the membership |

better-auth's `cookieCache` would put a copy of the session in the browser and believe it for a while without asking the table, so a session that was ended would still be accepted until the copy expires. It stays off.

**Tokens from others are verified, never only decoded.** The app accepts no signed token that somebody else issued: it has no sign-in through another provider and mounts none of better-auth's HTTP routes. Invite links and the other tokens the app hands out itself are random values that we look up, not signed statements. Before a signed token from outside is accepted, such as a provider's ID token, its signature (with a fixed algorithm), issuer, audience and expiry must be verified, and its nonce when it signs somebody in. If another service ever has to trust us without our database, it should get a short-lived signed token and verify the same things.

`tests/unit/token-decoding.test.ts` refuses code in `src/` that decodes a token without verifying it, the better-auth settings that would bring such code in or keep a session in the browser, and its code, phone and magic-link sign-in plugins. The test's header says what it cannot see.

## Renewing a login (CLK-480)

Rule: a login ends 30 days after the last visit that renewed it. Reading a session writes nothing (`deferSessionRefresh` in `src/server/auth.ts`). Only `POST /api/session/renew` moves the end, in the database and in the browser's cookie with the same answer, and at most once a day. `<KeepSignedIn>` in the app's layout calls it when it is due and somebody opens a page or comes back to the tab.

A page can't do it, because it can't send a cookie while it renders: it would move the database's end and leave the browser's as it was.

| area | threat | control | test (`tests/integration/session-renewal.test.ts`) |
|---|---|---|---|
| session | One that ended, was logged out or was closed by a password change is used again | `getSession()` refuses it before anything is written. The renewal updates the row by its token and never inserts, so a row deleted meanwhile stays deleted | "does not bring back …" (three); "does not renew a session that a password change closed …" |
| session | The row and the cookie say different ends | One library call makes both, and the route sends that cookie | "moves the row and the cookie to the same new end …"; `tests/e2e/session-renewal.spec.ts` |
| cookie | The new one loses a flag or changes its value | better-auth builds it as it does at login | the same two |
| recent login | A renewed login counts as a recent one | `created_at` never moves | "moves the row and the cookie …, and nothing else" |
| origin | Another site makes the browser renew | `ownOrigin`, before the session is read | "refuses … before it looks at the session" |
| load | A write or a request for each page view | The layout says when the next renewal is due; until then the browser sends nothing and the route writes nothing | "writes nothing and sends no cookie …"; `src/components/layout/keep-signed-in.test.ts` |

Accepted: a login that is in use has no greatest age. It ends by logging out, by "Log out other devices" or by a password change. If the answer to a renewal is lost on its way, the browser keeps the old end until the next renewal a day later.

## Sign-in methods (CLK-468)

Rule: what a product offers is code, `src/config/sign-in.ts`, reviewed and tested like the rest. The environment holds only keys, so no setting can open a method nobody tested. A method that is off is refused by the server, whatever page or request asks for it.

| threat | control | test |
|---|---|---|
| A method that is off is called directly | Three locks. Our own actions ask `signIn()` first. better-auth is configured without the method. And `src/server/auth-routes.ts` says for every better-auth endpoint which method it needs, and refuses it before its input is read: switching better-auth's password off closes only its sign-in and sign-up, not the endpoints that check, change, set or reset one | `tests/integration/sign-in-methods.test.ts`: each endpoint and action, with every table compared before and after |
| An update or a plugin brings an endpoint nobody thought about | One that is not in the list is refused | `tests/unit/auth-routes.test.ts` |
| A setting is forgotten and everybody is locked out | The app doesn't start when no method works | `tests/unit/sign-in-methods.test.ts`, `src/instrumentation.test.ts` |
| Half a configuration looks healthy | The app doesn't start. The message names settings, never a value | the same |
| A switch makes an unproven address count as proven | Nothing writes `email_verified` from a switch | `tests/integration/sign-in-methods.test.ts` "a flag never makes" |
| The public health answer helps a stranger | It says `on`, `off` or `not configured` for each part. The names of settings are in the log and in `pnpm pipeline status` only | `tests/e2e/health.spec.ts` |

Accepted: switching a method off doesn't end the sessions it opened; they can still be used, and log out, as before. While the password is off, an account can't be deleted either, because nothing else proves who is asking (part c of CLK-468).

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

## Invites (CLK-357)

Rule: an invite is valid only while its sender may still give its role (`mayInvite` in `src/server/roles.ts`), judged by the sender's role at that moment. While it is pending, one that is not valid stays in the list, marked, until an owner or admin keeps it (and so becomes its sender) or revokes it. An invite is pending (`pendingInvite` in `src/server/invites.ts`) while it is unaccepted, unexpired, and no invite for the same workspace and address was accepted at or after the time it was made.

| area | threat | control | test (`tests/integration/invite-sender.test.ts`) |
|---|---|---|---|
| accept, preview | The sender was demoted, removed or is unknown | The sender's membership is read when the invite is shown, and `for share` in the accepting transaction | "an invite whose sender …"; "is not valid until an admin keeps it" |
| accept | A role change or a revoke is not committed yet | The accept waits for the row and reads it again | "an accept and a change at the same moment" |
| revoke | The invite was accepted a moment before, and the admin is told it is revoked | The `DELETE` takes unaccepted rows only, so it waits for an accept and looks again; a second read, filtered by the workspace, only words the answer | "a revoke and an accept" |
| second invite | One pending invite per membership | Joining spends the address's pending invites, an earlier one stops being pending, and a removal revokes them | "one pending invite per membership" |
| keep | A used, spent, expired or revoked invite is brought back, or someone else keeps one | Keep takes pending invites only, reads the caller's role under a lock and changes the sender alone | "keep invite" |
| accept, removal, keep | Crossing changes deadlock | Membership rows first, then invite rows in `id` order | "a removal's locks"; "locks the address's invites in id order" |

## Email (CLK-452)

Rule: a message holds an address and often a link that opens an account, so nobody reads either from a log, an error, the database or a backup. `src/server/email/` builds, seals and sends; the rest of the app imports only its index. `src/server/mailer.ts` is the only file that reads its settings. Production has no transport until the owner sets one, and no feature sends a message yet.

| area | threat | control | test (`src/server/email/`, `tests/integration/`) |
|---|---|---|---|
| content | HTML or a header is injected through a name or another text from a person | One function builds both parts and escapes all of it. A subject with a line break or a control character is refused, and a paragraph stays one line | `message.test.ts` "escapes every field", "refuses the subject" |
| link | A forged `Host` header or a wrong setting sends the person to another site | The link must start with the app's configured origin, compared after parsing. The error doesn't repeat it | `message.test.ts` "refuses the link" |
| waiting message | Someone reads the database or a backup | AES-256-GCM with a key derived from the app's secret. The address is stored only as an HMAC. The content is deleted once the message is sent or given up, and a CHECK refuses a settled row that still has it | `seal.test.ts` "shows nothing of the message"; `email-outbox.test.ts` "no column of a waiting row" |
| waiting message | A sealed message is copied onto another row | The row id is part of the encryption | `seal.test.ts` "can't be opened on another row" |
| mailbox | The test mailbox, which anyone can read, is on in production | An allow-list of environments; production, an unset and an unknown one are refused, and the server doesn't start. Compose sets it for app-dev and app-test only | `src/server/mailer.test.ts` "where the mailbox is allowed"; `src/instrumentation.test.ts`; `tests/unit/compose-email.test.ts` |
| mailbox | The page that reads it answers where there is none | A 404 unless the transport is the mailbox | `src/app/api/mailbox/route.test.ts` "is not there without the mailbox" |
| settings | The deploy rehearsal, which runs on a copy of real data, sends that mail again | Every transport is refused there | `settings.test.ts` "refuses every transport in the deploy rehearsal" |
| settings | An incomplete setup looks healthy and loses mail, or an error shows a key | The app refuses the settings and names them, never a value. The address must be https | `settings.test.ts`; `src/instrumentation.test.ts` |
| provider key | It goes to another server, or over an open connection | One configured `https` address. A redirect is an error, not followed, so the key and the message go nowhere else | `http-sender.test.ts`; `settings.test.ts` "refuses a wrong" |
| provider key | It reaches the log | No error or line shows a setting's value, and the log removes the values of settings whose name says key | `mailer.test.ts` "shows no value"; `src/lib/error-log.test.ts` "secretValues" |
| health | The public health answer tells a stranger which provider is used, or how much mail waits or fails | It says `ok` or `late` and nothing else. The rest is in the log | `mailer.test.ts` "mailHealth"; `tests/e2e/health.spec.ts` |
| sender | Invisible characters turn the sender's name around | They are refused in `EMAIL_FROM` | `settings.test.ts` "refuses a wrong" |
| sending | The provider is slow or down, and a request or a transaction waits for it | The message is a row of the caller's transaction. A worker sends it with no transaction open, 10 s at most, and tries again until it expires | `email-worker.test.ts` "a sender that never answers" |
| sending | The process dies after sending, or two processes run during a swap, and a message goes out twice | A claim skips rows another worker holds and leases its own for 60 s. Every attempt uses the row id as the idempotency key, and a late answer can't change a newer attempt. A send may take at most half the lease | `email-worker.test.ts` "two workers and a crash", "the lease" |
| sending | A message expires while it is being sent, and another process marks it failed | It is left alone until the lease ends | `email-worker.test.ts` "a message that expires" |
| sending | A provider's answer repeats the address, and it reaches the log or a column | Only a code and an id of our own shape are kept, and a log line takes nothing else | `email-worker.test.ts` "no log line, status or column"; `src/lib/error-log.test.ts` "emailLine"; `tests/integration/mailer.test.ts` |
| limits | The app is used to flood someone's inbox, or one kind of message uses up the provider's quota | Per address 5 an hour and 10 a day, counted under a lock in Postgres, and a cap per kind. The numbers are the caller's | `email-outbox.test.ts` "limits" |

Accepted: requests in flight can pass the cap per kind by a few, because that count takes no lock. Delivery is at least once: after a lost answer the message is sent again under the same key, and the provider drops the second. Anybody who reaches app-test or app-dev can read its mailbox; both hold demo data and listen on loopback only.

## Workspace settings (CLK-352)

Rule: a change to rates, the currency or the workspace name is judged by the role the caller holds when it is saved, read by `changeSettings` in `src/server/current-role.ts`. Refused, it writes nothing and answers with the sentence a member gets.

| area | threat | control | test |
|---|---|---|---|
| rates, currency, name | The caller is demoted or removed while the change waits for the workspace | The role is read from the caller's membership row after the workspace row is locked | `tests/integration/settings-role.test.ts` "a change that waited for the workspace" |
| rates, currency, name | A role change is not committed yet when the role is read | The row is read `for share`, so the read waits for it | `settings-role.test.ts` "a demotion that is not committed yet is waited for" |
| rates, currency, name | A role change starts after the role was read | It waits for the lock, so the settings change counts as made first | `settings-role.test.ts` "a demotion waits for a change that was already allowed" |
| rates, currency, name | A role the caller holds in another workspace counts here | The membership row is filtered by the workspace | `settings-role.test.ts` "a role held in another workspace does not count" |
| a person's rate | It crosses a role change on the same two people and they deadlock | Both membership rows are locked in one statement ordered by `user_id` | `settings-role.test.ts` "in user_id order" (both directions) |
| a scope's rates | A member calls the actions that read or change them, for their own rate too | The read is null for a member and the change is judged by the locked role; both answers hold no amount and no currency | `tests/integration/rates.test.ts` "answers a member with no amount and no currency" |
| a scope's rates | A missing or malformed scope is taken for the workspace, whose rate is everybody's | The three actions in `src/app/(app)/settings/actions.ts` parse it with `rateScopeInput`, which takes only an explicit null for the workspace | `rates.test.ts` "never takes it for the workspace" |
| any change | A new function trusts the role read at the start of the request | It fails the unit check unless listed with its reason | `tests/unit/current-role.test.ts` |

## Billing (CLK-456)

Rule: the payment provider is the record. We keep a copy, changed only by what its API answers to us. Nobody loses anything without the provider's word, and no table, log line or error holds a card, an address, a name or an event's content. `src/server/billing/` is the module; `src/server/plan.ts` is the only way to it, apart from the webhook route and the health answer. No environment has a provider yet.

| area | threat | control | test |
|---|---|---|---|
| plan | A customer from before billing loses something | `legacyBefore` is null, so every workspace keeps everything. Once set, the date may move later, never earlier | `src/config/billing.test.ts` "every workspace is on Early customer"; `tests/integration/billing-store.test.ts` "a workspace from before the migration keeps everything" |
| plan | Somebody is charged and the app doesn't show it | `planState` carries a subscription that can still be charged, also for a workspace that keeps everything | `src/lib/billing/plan.test.ts` "is shown while it can be charged" |
| plan | A billing query fails, and nobody can join an early customer's workspace | `memberLimit` answers "no limit" for it without reading the subscriptions | `billing-store.test.ts` "also when its subscriptions can't be read" |
| plan | Our price list lacks a price that somebody pays | The best plan we sell | `plan.test.ts` "a price we don't know" |
| copy | A late answer undoes a newer one | Each question to the provider takes a number first, and an answer is saved only over a lower one | `billing-store.test.ts` "an older ticket arrives last"; "two at once" |
| copy | A subscription is moved to another workspace | `workspace_id` is never updated | `billing-store.test.ts` "the same subscription with another workspace" |
| copy | A workspace is deleted, and nobody knows that a card is still charged | The subscription stays, without a workspace | `billing-store.test.ts` "outlives its workspace"; `workspace-purge.test.ts` "is removed with everything in it" |
| purchase | Somebody pays twice, on two pages | One open checkout per workspace (the key of `billing_open_checkouts`). The earlier page is closed at the provider before another is asked for, and no address is shown before it is stored | `tests/integration/billing-one-page.test.ts` "S31" to "S35"; "no second open checkout"; "the app can't turn an open checkout into another" |
| event | Somebody invents an event | The signature is checked over the raw bytes before anything is parsed or stored: 400, no query | `tests/integration/billing-stripe.test.ts` "400, no row and no work for"; `billing-webhook-route.test.ts` "without a query" |
| event | A real event is repeated, late, or out of order | Its id is the primary key, its content is never used, and the provider is asked what is true now | `billing-inbox.test.ts` "S6", "S7", "S8" |
| event | A flood of unsigned or huge posts | At most 256 KB are read, one HMAC, no query, one log line a minute. Next itself holds up to 10 MB of a body first and writes a warning of its own for each larger one, as for every address behind the proxy | `billing-inbox.test.ts` "1,000 of them"; `billing-webhook-route.test.ts` "the size of a body" |
| event | A buyer names another workspace | The reference is the random id of a purchase we stored. Anything else is assigned to nobody, logged and counted, and a subscription we have never moves | `billing-inbox.test.ts` "S23" |
| event | A wrong key, a 404 or an outage ends plans | No answer and "it doesn't exist" leave the copy as it is | `billing-inbox.test.ts` "an active copy stays"; `billing-stripe.test.ts` "a wrong key ends nobody's plan" |
| event | Two processes handle one event, or one stops in the middle | `skip locked`, a lease of 2 minutes, and a settle that counts only for the last claim | `billing-inbox.test.ts` "S9" |
| event | Somebody who recorded a real event that came to nothing sends it again and again | Each repeat of such an event costs one question to the provider and one line in the log. The signature counts for 5 minutes, and an event is asked about by one process at a time. An applied event costs nothing | `billing-inbox.test.ts` "a resend starts again", "S6" |
| event | A handler that stalled settles an event that was sent again meanwhile | A claim settles only while its own lease is on the event | `billing-inbox.test.ts` "one that wakes up after its event was sent again" |
| event | The address is called under another host name | The proxy's host check still applies; only the session check lets it through | `tests/unit/billing-webhook-proxy.test.ts` |
| log | An amount, an address, a key or the provider's words get into a line | Each field has to be a number, an id or a word of ours | `src/lib/error-log.test.ts` "billingLine"; `billing-inbox.test.ts` and `billing-stripe.test.ts` "S27" |
| health | The public health answer tells strangers about the business | For billing it says only `ok`, true or false. The provider, the counts and the ages are in the log, which only an operator reads | `billing-webhook-route.test.ts` "says only that billing is all right" |
| tables | Personal data gets into them | There is no column for it | `billing-store.test.ts` "is exactly this" |
| settings | The test provider gives plans away in production | An allow-list of environments; an unknown one is refused, and the server doesn't start (`src/instrumentation.test.ts`). Compose gives app-prod no billing setting | `src/server/plan.test.ts` "refuses the test provider"; `tests/unit/compose-billing.test.ts` |
| settings | A test key in production, or a live key elsewhere | The key's prefix is compared with the environment | `src/server/billing/settings.test.ts` "fits only where live is" |
| settings | An error shows a key | Errors name settings, never values. The log also removes both secrets | `settings.test.ts` "without showing it"; `src/lib/error-log.test.ts` |
| settings | The deploy rehearsal, which runs on a copy of real data, calls a provider | Every provider is refused there | `settings.test.ts` "refuses every provider in the deploy rehearsal" |

## Stripe (CLK-462)

Rule: an event counts only when Stripe signed its exact bytes with our secret in the last 5 minutes, and even then it only says which subscription to ask about. What Stripe answers counts only in the documented shape and in the mode (test or live) of our settings. The adapter is `src/server/billing/providers/stripe*.ts`.

| area | threat | control | test (`src/server/billing/providers/`) |
|---|---|---|---|
| event | A forged or changed event | HMAC-SHA256 over the time and the raw bytes, compared in constant time. Nothing is parsed before | `stripe-webhook.test.ts` "the signature", with values made by the `openssl` command; "parses nothing before the check" |
| event | A real event is sent again later | 300 s in both directions; the time is part of what is signed | "s after it was signed"; "a newer time in the header" |
| event | A weaker signature scheme is accepted | Only `v1` counts | "doesn't count" |
| event | Events are lost while the secret is changed | Any of several `v1` may match | "accepts one of several v1" |
| event | A real event in a shape we don't know is dropped in silence | An error in our log, not a refusal as if it weren't signed. Stripe sends it again either way, as after every answer but a 2xx | "signed, but …" |
| event, answer | Test data reaches production, or the other way round | `livemode` is compared in every event and every answer; the key's prefix at the boot | "the other mode", both ways; `settings.test.ts` |
| answer | Stripe changes a field or a status and somebody gets or loses a plan | The version is pinned, every answer is checked with zod, an unknown status is an error | `stripe.test.ts` "refuses …" |
| key | A live key lies in an environment where money isn't real, unused and unnoticed | Outside production a live key stops the boot whatever `BILLING_PROVIDER` says. In production with billing off it doesn't: that is the emergency switch | `settings.test.ts` "a live key" |
| request | The key is sent to another host | The host is a constant, and a redirect is an error | `stripe-http.test.ts` "follows no redirect" (real servers) |
| request | An id from outside changes the address of a request | An id must look like one before it becomes part of a path | `stripe.test.ts` "asks nothing for an id like" |
| key | The key leaks and does more than we need | A restricted key (`docs/operations.md`, "Turning Stripe on") | the owner's step |
| logs | A key, an address or Stripe's own text in a log or an error | Errors have a code from a closed list and no `cause`; the adapter logs nothing | `stripe.test.ts` "S27", with canaries |

## Deleting a workspace (CLK-444)

Rule: a workspace with a `purge_at` is deleted. It is hidden from everyone at once (`liveWorkspace` in `src/server/workspaces.ts`), and once the date has passed the app removes its rows and then the workspace (`src/server/workspace-purge.ts`). Without a date, or with one that is still ahead, nothing is removed. Two things set the date: the owner in Settings, 14 days ahead (`src/server/workspace-deletion.ts`, CLK-445), and the deletion of its owner's account, a minute ahead (below). In Settings, `src/server/workspace-contents.ts` ends the running timers.

| area | threat | control | test (`tests/integration/workspace-purge.test.ts` unless named) |
|---|---|---|---|
| delete | An admin, a member or a former owner sends the request by hand | The role must be `owner`, read from the locked membership row after the workspace's row is locked | `tests/integration/workspace-deletion.test.ts` "a refusal changes nothing" |
| delete | The owner is replaced while the request waits | The same: the role is read after both locks | the same file, "an owner who is replaced while the request waits" |
| delete | A page left open on another workspace deletes the wrong one | `getContext()` compares the page's workspace; the request also names it and the server compares it again | the same file, "a page of another workspace"; `tests/e2e/delete-workspace.spec.ts` |
| delete | One wrong click takes a team's records | The name has to be typed, the server compares it too, and nothing is removed for 14 days. The members get no email yet | the same file, "a wrong name" |
| delete | A change of its name, rates or currency waits behind the deletion and is saved on the deleted workspace | `changeSettings` takes only a live workspace, checked once its row is locked | the same file, "a change of its settings that waits behind the deletion" |
| delete | It is sent twice | The second finds no live workspace, and the date stays | the same file, "asks twice" |
| delete | Somebody learns how much a workspace holds | The counts are read through the caller's own membership as owner | the same file, "is told to nobody else" |
| delete | It crosses the deletion of the owner's or a member's account | Both lock the workspace's row first, then memberships, then timers. Whichever comes first counts, and a workspace that is already deleted keeps its date, also when its owner's account goes: then nobody can restore it | `tests/integration/workspace-account-deletion.test.ts` |
| restore | Someone restores a workspace that isn't theirs, or learns its name | Only its owner, by the person of the session: the list is read through their membership, and a restore reads the role from the locked membership row. Every refusal is the same sentence (`restoreWorkspace`, CLK-446) | `tests/integration/workspace-restore.test.ts` "a refusal says the same to everyone"; "the role that counts" |
| restore | A workspace that has lost rows comes back | A restore needs the date ahead, the purge needs it passed, and both hold the workspace's row lock. The restore reads the clock in a statement after the lock, because Postgres does not check a condition again after a wait for a lock alone | the same file, "while the purge runs" |
| restore | The owner deletes the account after the workspace | The date stands and nobody can restore it: only the owner could delete it, so nobody is given their rights. Both lock the workspace, then the membership, so one of them wins; after a restore the account deletion is refused, because the person owns a shared workspace | the same file, "an owner who then deletes their account" |
| restore | It comes back without what it pays for | Nothing is removed before the date, so its subscription and its open checkout are as they were | the same file, "keeps its subscription and its open checkout" |
| restore | Old invites work again | Intended: a pending invite comes back with the workspace, and still ends on its own day | the same file, "makes a pending invite work again" |
| purge | It removes another workspace's rows | Every `DELETE` names the workspace, in the statement and in its subquery. The id comes only from a row whose date has passed | "leaves the other workspace as it was": digests of every table before and after |
| purge | A workspace with no date, or a later one, is purged | Every batch reads the date again under the workspace's row lock, and every `DELETE` carries it too | "no date"; "a date in the future"; "a date … between two batches" |
| access | A member still gets in through the active workspace, the switcher or an invite | `liveWorkspace` in every query that turns a membership or an invite into access | `tests/integration/workspace-hidden.test.ts`, one case per reader |
| purge | A new table keeps the data of a deleted workspace | `PURGE_ORDER` and `LEFT_TO_CASCADE` together name every table with a `workspace_id` | "every table with a workspace_id is purged or left to a cascade" |
| purge | It holds locks for long, or two processes purge at once | Batches, a 500 ms `lock_timeout`, an advisory lock, 10 s per run | "gives up on a held row"; "leaves a workspace whose row someone holds"; "while another process purges" |
| purge | One workspace that keeps failing keeps the others from being removed | It is logged and skipped, and the run goes on with the next due one; the next run tries it again | "goes on with the next due workspace when one fails" |
| purge | It fails every time and nobody notices | Each run counts the workspaces more than 2 hours past their date: an `error` line, `/api/health`, and a notification from the deploy loop (`docs/operations.md`, "Workspace purge") | "alerts once about a workspace that is hours past its date"; `scripts/lib/cd/purge-watch.test.ts` |
| access | After a rollback, an older version opens a workspace that is partly removed | Members and invites are the first rows to go | "loses its people and invites before anything else" |
| log | A customer's text reaches the log | The line has the workspace's id, counts, the time and a sanitized error | `src/lib/error-log.test.ts` "workspacePurgeLine", "the other lines about a deleted workspace" |

Accepted: after a rollback to a version that does not know the column, a hidden workspace whose removal has not started is visible again until the next deploy, and nothing is purged meanwhile. An email about a workspace that was queued before its deletion is still sent, with its name and perhaps a link that no longer works; nothing in the app queues one today (`docs/operations.md`, "Workspace purge").

## Deleting an account (CLK-447)

Rule: the person goes and the team's hours stay. One transaction (`src/server/account-deletion.ts`) deletes what opens the account (every sign-in method, session and pending link), every membership and every invite to the address, and empties the `user` row: "Deleted person" and four characters of its random id, a made-up address, default settings, `deleted_at`. Entries, rates and "created by" keep pointing to that id. A workspace the person owns alone is deleted a minute later; one with other people in it refuses the deletion. The page is `/account/delete` (CLK-448). It needs a session and no workspace, and it says before and after what goes and what stays: a change to the deletion changes its words and `src/config/legal.ts` too.

| area | threat | control | test (`tests/integration/account-deletion.test.ts`, races in `account-deletion-races.test.ts`) |
|---|---|---|---|
| caller | A session left open is used to delete the account | The password is checked again, in the login limiter's budget | "a wrong password, counted with the logins" |
| caller | A request deletes somebody else | Whose account it is comes from the session; there is no parameter for it | "touches nobody else's row": every table before and after |
| session | A login that had the password accepted just before gets in | Its session waits for the `user` row. Then the credential is gone, so the login is refused; a session made without a password is deleted by the hook in `src/server/auth.ts` | "a login at the same moment" (three) |
| person | A request in flight brings the name back, starts a timer, adds an entry for the person, creates or joins a workspace | `holdAccount` in each of those transactions, and `deleted_at` in the profile's `WHERE` | "a request of the same person behind the deletion" |
| workspace | Somebody joins while the workspace is judged "owned alone" | People are counted once the sender's membership is locked, which every accept needs | "who accepts an invite to the person's own workspace is counted" |
| team | Hours or amounts change | Entries and rates are not touched, but for a running timer, which is stopped | "stay, with the same totals and amounts" |
| person | The name or the address is still somewhere | The row is emptied, invites to the address are deleted, and the export leaves the address out | "leaves no name, address, picture or time zone in any column" |
| person | A new table or column keeps something about the person | The test fills every column of `user` and knows every column that points to it | "every column that points to a person is known" |
| address | Whoever signs up with the freed address gets what the old account had | A new id. Only pending invites are found by address, and they are deleted | "signs up again as somebody new" |
| all | It stops halfway | One transaction. A lost connection or an error in the last statement leaves every row as it was | "an error at the last step"; "whose connection is lost in the middle" |
| page | Another site makes the browser send the form, or frames the page to trick a click | The form is a server action, so Next compares the origin; framing is refused on every page; and the password is typed | `tests/e2e/early-form-post.spec.ts` (another origin), `tests/e2e/security-headers.spec.ts`; the password row above |
| page | The lists name a workspace the person has left, or show somebody else's | Only the session's own memberships are read, and no id from the request chooses what is read | `planAccountDeletion` in "one that is deleted already neither blocks nor is named" |
| page | Another account was signed in from a second tab since the page opened, perhaps with the same password | The page names the account and its form sends that id. Another one than the session's is refused before the password is judged, and the page is drawn again | "opened for another account with the same password"; `tests/e2e/delete-account.spec.ts` "a page opened for one account" |
| page | What the page listed is no longer true when the button is pressed | The form sends the ids of the workspaces that go. If one outside that list would go, the press is refused, before the password and again under the locks; a workspace somebody joined blocks. The ids can only refuse, never choose what is deleted. A team joined meanwhile does not refuse: its entries stay | "does not delete a workspace it never listed"; "a workspace the person creates meanwhile"; `tests/e2e/delete-account.spec.ts` "a workspace that somebody joined meanwhile" |
| page | The public last page tells who had an account | It reads nothing from the request, so it is the same for everybody | `tests/e2e/delete-account.spec.ts` "the last page is the same for everybody" |
| locks | It crosses a role change, a removal or another deletion | One lock order (`docs/schema-contract.md`, "Money"), 5 s per lock; a deadlock all the same is answered "busy" | "somebody else's change at the same moment"; "answers busy" |

Accepted: what people wrote in descriptions stays, because it is the team's record. Three requests in flight are still saved, with the random id alone: an invite the person sends (it can't be used without its sender), the undo record of an entry they delete (gone within minutes), and who added an entry for somebody else. The limiter's row for the address (a digest) stays up to 24 hours and the email module's (a keyed digest) 30 days. Backups keep the person until newer ones replace them, and a restore brings them back until the steps in `docs/operations.md`, "Restore", are done. A subscription of a workspace that goes is not cancelled by this: that has to be built before billing is switched on.

## Stop (CLK-354)

Rule: `POST /tracker/stop` (`src/app/(app)/tracker/stop/route.ts`) checks the origin, then the session, then the body, and only then acts. It stops the caller's own running timer in the session's workspace, and refuses a request that was over 5 s on its way.

It is a route because Next runs a tab's server actions one at a time: a Stop would wait behind one that gets no answer. Next checks the origin only for actions, so a route has to do it itself.

| area | threat | control | test (`tests/integration/stop-route.test.ts`) |
|---|---|---|---|
| origin | Another site, or another app on the same host with another port, makes the browser send a Stop. The session cookie's `SameSite` treats ports as one site | `ownOrigin` (`src/lib/app-origin.ts`) accepts only the origins this app is served on | "refuses … before it looks at the session or the body"; `src/lib/app-origin.test.ts` |
| origin | The request names no origin | Refused. Browsers send `Origin` with every POST made by `fetch`, so our own pages always have it, and a missing one can't be told from a foreign one | "no origin at all"; "an opaque origin" |
| origin | A new route handler forgets the check | Every handler that exports a write method calls `ownOrigin` or is listed with its reason | `tests/unit/route-origin.test.ts` |
| timer | Someone else's timer, another workspace's, or a newer one of the caller | The timer is read by the session's user and workspace, and stopped only if it is the one the request names | "never reaches someone else's timer"; "leaves another timer of the caller alone" |
| timer | A Stop the browser gave up on arrives later and ends a timer the person was told may still run | `late`, judged under the timer lock, so waiting for the lock counts too | "refuses a Stop that was sent six seconds ago"; "counts the time a Stop waits for the timer lock" |
| timer | Made-up `sentAt` or `agoMs` | They reach only the caller's own timer, and the end stays within 5 minutes and after the start | `tests/integration/timer-intent.test.ts` "refuses a press …" |
| timer | After a Stop that found no timer, the question where it runs (`findMyTimerAction`) reads across workspaces | It takes no argument, reads only rows of the session's user, and gives a workspace's name only through their own membership | `tests/integration/find-my-timer.test.ts` |
| body | A large or malformed body | Read only for a signed-in caller, parsed by a strict schema | "asks who is calling before it reads the body"; "answers 400"; `tests/integration/garbage-input.test.ts` |

Accepted: a browser clock moved forward while the page is open can let a late Stop through, until a `late` answer or a page load corrects it. Other answers don't: the page keeps the largest difference it has seen.

## Last workspace (CLK-400)

Rule: the browser remembers, per person, the workspace they last chose (cookie `hourglass-<env>.last_workspace`: ids only, at most 5 people, kept after log out). Login copies it into the new session once, if the person is a member then. The session row alone decides after that.

| area | threat | control | test (`tests/integration/last-workspace.test.ts`) |
|---|---|---|---|
| login | An edited cookie, another person's entry on a shared computer, or a workspace the person has left, opens a workspace that is not theirs | Looked up by the id that just signed in, and set in one statement that requires that person's membership; every request checks it again (`resolveMembership`) | "a workspace the person is not in is never opened" |

## The workspace a page shows (CLK-373, CLK-379)

Rule: a request says which workspace its page shows, and `getContext()` (`src/server/context.ts`) refuses it before anything is read or written when the session is in another one. The value chooses nothing: data still comes from the session's workspace only. It exists because one session serves every tab, so a switch in one tab moves them all.

| request | how it names the workspace | when it names none |
|---|---|---|
| server action, `POST /tracker/stop` | `x-action-workspace`, set by the browser (`src/instrumentation-client.ts`) | refused, one log line |
| download (`/reports/export`, `/profile/export`) | `workspace` in the address | 409 in words, one log line |
| page read (navigation, refresh, prefetch) | `x-page-workspace`, set by the browser | passes: a first load has none, and a tab's own switch leaves it out |

A refusal over another workspace writes no log line. Nothing here is a defence against a person who makes up the value: they reach only a workspace their session already gives them.

An action is told from a page render by two signals that must both say "render": Next's request phase and React's `cache()`. Neither is a public promise, so **a Next or React update needs `tests/e2e/two-workspaces.spec.ts` green on a real build**; it runs in the deploy's release gate.

| threat | control | test |
|---|---|---|
| A tab left behind writes into the session's workspace | the check in `getContext()` | `tests/e2e/two-workspaces.spec.ts`, `tests/integration/workspace-guard.test.ts` |
| A new action or route goes without it | it calls `getContext()` or is listed with its reason | `tests/unit/workspace-guard.test.ts` |
| A form posts an action before the scripts load, without the header | no form is given a server action itself | `tests/unit/workspace-guard.test.ts` |
| The page reads of a tab's own switch refuse it | page reads go unnamed until the shell is drawn again, the page and the header's timer inert, 10 s at most | `tests/e2e/workspace-switch.spec.ts`, `src/lib/shown-workspace.test.ts` |

Accepted: for up to 10 s of a tab's own switch a link can show the new workspace's page under the old name, inert. A tab whose switch was lost refuses writes until it is reloaded.
