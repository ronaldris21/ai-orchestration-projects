# Client test plans: first production deploy (Sprint 1)

What each client persona does against **production, http://hourglass.localhost:3200**, once Sprint 1 ships. By then production should have the shell (CLK-1), auth with workspaces and roles (CLK-3), clients and projects (CLK-5), tags (CLK-12), the time-entry core (CLK-4) with the timer bar (CLK-7), and the customer seed (CLK-18). Logins are in [`personas.md`](personas.md), and the password is `PERSONA_PASSWORD` from `.env.personas`.

**Rules for every client:**
- Before the customer seed (CLK-18) is deployed, the persona logins don't exist. Until then, every persona signs up a fresh account named `<persona>+s1@example.com`, in its own new workspace. Production refuses `.test` addresses at sign-up and invite (CLK-125), so never use one for a fresh account.
- **Customer workspaces are look-only.** Brightline Studio, Nomad Dev and Kestrel Accounting hold customer data, so agents only navigate and read there: history, totals, lists, layouts. Every step that creates, edits, starts or deletes something runs in that persona's **twin**, a sandbox workspace seeded with the same shape of data (CLK-18). `pnpm hg` (CLK-34) enforces this: it refuses mutating commands in the three customer workspaces. Steps below are tagged **[look]** (customer workspace) or **[twin]** (the twin login). Decision: PM, 2026-12-05 23:15.
- Each complaint goes to the inbox in [`COMPLAINTS.md`](../../../ai-setup/rules/COMPLAINTS.md) format, with the build (`/api/health` version), exact steps, expected vs actual, and a screenshot when it's visual.
- If something isn't built yet (a feature on the roadmap for S2, such as the entry list, editing, reports or the calendar), file it as a `feature-request` at most once, mentioning the roadmap. Don't file it as a bug.

## freelancer: `dev@nomad.test` (Nomad Dev, owner) · twin `freelancer@sandbox.hourglass.test` (Freelance Twin, owner)
0. **[look]** In Nomad Dev, check that this month's history is there and that day totals look right for long timer days, including the week tracked from Lisbon.
1. **[twin]** Log in, start a timer from the tracker with "Bugfix for client A", reload, and check it's still running with the right elapsed time.
2. **[twin]** Open a second tab: the same timer shows as running. Stop it in tab 2, then focus tab 1, which shows it stopped.
3. **[twin]** Start timer A, then start timer B without stopping A. Exactly one is running, and A got an end time.
4. **[twin]** Leave a timer running 10+ minutes in a background tab and check the elapsed time against the clock (tab throttling).
5. **[twin]** Edit the running timer's start time to 30 minutes ago, and try a future start (it should be refused).
6. **[twin]** Change your profile time zone (e.g. to Europe/Lisbon) and check the running timer's start time shifts in display but the elapsed time doesn't change.
7. **[twin]** Create 4 clients and a project for each (if you're owner or admin), and find them in the Projects/Clients pages.

**Expected complaints:** no entry list or editing yet (S2: CLK-8, CLK-9), no project picker on the timer (CLK-14), the elapsed time drifting in a throttled tab, a slow timer start.

## agency-owner: `owner@brightline.test` (Brightline Studio, owner) · twin `agency-owner@sandbox.hourglass.test` (Studio Twin, owner)
1. **[look]** Log in, and check the workspace name and the seeded clients, projects and tags are there.
2. **[twin]** Create a client, rename it, archive it, and find it under "Archived". Try a duplicate client name (expect an inline error).
3. **[twin]** Create a tag, rename it, archive it.
4. **[twin]** On the Team page, invite a member (copy the link), sign up through it in a private window, and check the new member's role is `member`.
5. **[twin]** As that member: the Clients page is read-only, and the server refuses a crafted create.
6. **[twin]** Change the member to `admin` and back. Remove them, and check their session loses access.
7. **[look]** Compare the shell, sidebar and Projects/Clients layouts with Clockify's (using [`reference/`](reference/README.md)).

**Expected complaints:** no reports yet (S2: CLK-15), no rates (M2), layout gaps compared with Clockify, invite links that don't expire.

## admin: `admin@kestrel.test` (Kestrel Accounting, admin) · twin `admin@sandbox.hourglass.test` (Accounting Twin, admin)
1. **[look]** Log in. The Team page lists 4 Kestrel members, and the founder is the owner.
2. **[twin]** Try to remove the owner and to demote yourself below admin (expect both refused, or a clear rule).
3. **[twin]** Create a second account through an invite, as a member. As that member, try every admin action, both from the UI and with crafted server-action calls.
4. **[twin]** Remove the member, and check their open session is cut off on the next request.
5. **[twin]** Check that clients, projects and tags created by an admin are visible to members but read-only for them.
6. **[twin]** Try changing a member's time entries (expect not possible in the UI yet; the server allows only admins).

**Expected complaints:** no team timesheet or audit trail (M2/M3), unclear errors on permission denials, role changes that need a reload.

## requester: `requester@brightline.test` (Brightline Studio, member) · twin `requester@sandbox.hourglass.test` (Studio Twin, member)
1. **[look]** Log in as a member. You see the tracker, and Clients/Projects/Tags are read-only.
2. **[twin]** Track a normal morning: 3 timers with descriptions.
3. Write requests framed as problems ("I bill clients monthly and need…").

**Expected complaints:** feature requests for monthly reports, project pickers, editing entries and favorites. The PM accepts or defers them against the roadmap.

## newcomer: `newcomer@sandbox.hourglass.test` (empty workspace), or a fresh sign-up
1. Arrive at `/` logged out. Can you tell what the product does, and sign up in under 2 minutes?
2. After sign-up, is starting a first timer obvious without reading anything?
3. Use the browser back button through sign-up, log in and log out.
4. Try a phone-sized window (375 px): the sidebar, timer bar and Start button.
5. Make a typo in the password, and use the wrong email at login. The errors should be helpful and not reveal whether an account exists.

**Expected complaints:** empty screens with no next step, jargon, the mobile layout, a slow first load.

## power-user: `power@sandbox.hourglass.test` (Power User Sandbox, about 1,500 entries)
1. Start and stop 20 timers quickly, and check that none is lost or duplicated.
2. Keyboard only: focus the description, press Enter to start, then stop.
3. Open 5 tabs. Every tab agrees on the running timer within 10 seconds of focus.
4. Create 50 projects and 30 tags quickly, and check the list and search speed.

**Expected complaints:** missing keyboard shortcuts (M3), no bulk actions, no entry list for the seeded history yet (S2).

## breaker: `breaker@sandbox.hourglass.test` (Breaker Sandbox)
1. Double-click Start. Click Start then Stop within 100 ms. Click Stop twice.
2. Use an empty description, a 3,001-character one, emoji, RTL text, and `<script>` in descriptions and client, project and tag names.
3. Set the start time across a DST boundary and before 1970, with the start after "now".
4. Refresh in the middle of a request. Go offline, click Start, and come back online.
5. Delete or archive a client that a project uses. Archive a project with a running timer (once CLK-13 links them).

**Expected complaints:** any 500 error, a duplicated running timer, XSS, wrong elapsed time. Every report includes exact repro steps.

## security: `security-a@…` (Sandbox Alpha) and `security-b@…` (Sandbox Beta)
1. **IDOR:** with B's session, read, update and archive A's clients, projects, tags and time entries by ID through server actions and API routes.
2. **Authn:** logout invalidates the session cookie (replay it). Check the login limits: after 6 bad attempts the delay message appears in seconds; a malformed email such as `x!1@y.test` gets the generic error; the 100-a-day ceiling is covered by tests, so don't drive it by hand. Check session fixation.
3. **Cookies and headers:** HttpOnly, SameSite and Secure flags; CSP; no stack traces in errors; `/api/health` leaks nothing secret.
4. **Injection:** stored XSS in every name and description field that renders elsewhere, and SQL metacharacters in search boxes.
5. **Business logic:** a member granting themselves admin with a crafted role-change call, and accepting the same invite link twice.

**Expected complaints:** `type: security` with severity. Anything that reads across workspaces is `sev: 1`, and the PM notifies the user.
