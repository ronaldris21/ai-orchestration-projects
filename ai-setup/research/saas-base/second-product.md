# The second product, and how the base stays true

Written 2027-01-01 by the session that owns the base. Code read at `origin/dev` `ca1edee4`. Nothing here is built yet; the tickets are CLK-471 to CLK-476.

## 1. The second product: Lendlist

**What it is.** A team writes down the things it lends (a projector, a camera, a key) and who has each one. One screen for the things, one dialog to lend, one button to take back. A person gets an email when something is overdue.

**Why this one.** It is not time tracking, a person understands it in a minute, and each small feature needs a different part of the base:

| Lendlist needs | so it proves |
|---|---|
| Two tables, `items` and `loans`, both with a workspace | the schema, the first migration of a new product, the rule that every row has a workspace |
| One open loan for each item, held by a unique index | that two people at once are handled as in the base (two lend, one gets a clear answer) |
| Roles: owner, **keeper** (manages things and loans), **viewer** (only looks) | roles with other names than Hourglass's, from one file (CLK-472) |
| An email the morning after a loan is overdue | the email module and the jobs list with a product's own job |
| Loans in a person's export, names removed when the person deletes the account | that a product can register its data in the privacy module |
| A home page that is `/items`, no timer in the header, no currency | that the product choices of CLK-471 can really be empty |
| Its own words on the landing page, no pricing | a module's content replaced, and a module left out |

**What it does not have:** photos, bar codes, calendar, reservations, reports, payments. If it needs more than about 600 lines of its own without tests, it is too big.

**Chosen modules for the proof:** accounts with password, teams, invites, email, legal pages, landing, privacy. Left out: billing. Shipped but switched off: Google, link by email. Left out and switched off are two different paths, so the proof needs both.

**Where:** `projects/lendlist/`, prefix `LND`, local tickets.

| dev app | `pnpm dev` | dev db | test app | test db | prod app | prod db | previews |
|---|---|---|---|---|---|---|---|
| 3400 | 3401 | 54331 | 3500 | 54332 | reserved 3600 | reserved 54333 | 3700-3799 |

Only development and a throwaway test database run, and both stop at the end: Docker has 5.8 GB on this machine and Hourglass's three environments live in it. No production for Lendlist.

### When it counts as proved

1. **Before it has a feature**, straight from the maker: it installs, builds and its own check command is green. Its word list is clean: no "Hourglass", "time tracker" or "timesheet" in any file.
2. In a browser: sign up, make a workspace, invite a second person, the email is in the local mailbox, the second person joins with the role that was given.
3. A viewer who calls the keeper's action directly is refused by the server.
4. The planted breaks of section 3 each turn its own checks red.
5. The feature is built by one builder from one ticket, and reviewed and merged by the normal gates. We write down the minutes and every place where the builder had to open a base file. **That list is the real result**: each entry is a knot the base still has.
6. The same once more with only the one sentence that says what the product does: the defaults make a project that is green.

## 2. How the base stays in step with Hourglass

Hourglass is the only place where base code is written. There is no second copy that somebody has to keep up to date (CLK-475).

1. **`templates/saas-next/` holds only what Hourglass can't give**: the first versions of the files a product fills in (home page, menu, roles, landing words, ports), and do-nothing versions for a module that is left out. The maker refuses a file there that would replace a base file.
2. **Everything else comes from one commit of `dev`** at the moment a product is made. The module files (CLK-473) say which files belong to which module.
3. **Each pull request in Hourglass** runs the fast half of the check in its unit tests: the maker plans a full and a small product, and an import that leads nowhere or a word of the old product is red. So a change that breaks the base is seen by the person who makes it.
4. **Every night** the slow half makes both products, installs, builds and tests them, and writes a record for that commit. A product is made from the newest commit with a green record. A security fix in the base is therefore in the next product one night later, or at once when the check is run by hand.

**Products that already exist** own their copy. Each keeps the commit it came from in `.ai-setup/product.json`. Running the maker again at that commit gives the files as they were delivered, so every later base fix falls into one of three groups without reading code:

| the product's file | what happens |
|---|---|
| still as delivered | the new version can be taken as it is, and the product's checks run |
| changed by the product | a ticket in that product, with the fix's diff |
| module not chosen | nothing |

A fix goes one way: a fault found in Lendlist's base code is fixed in Hourglass, then comes back. The script for the three groups is not planned yet; it is the first follow-up once Lendlist exists.

**When to stop using a template.** When a second product has taken the same module's changes three times without editing it, that module can become a package.

**Projects of clients** live in their own repository, and the installed plugin ships `ai-setup/` only. So kickoff takes the path of a checkout that has the template (added to CLK-476).

## 3. How a new product proves the security rules

A rule written in a document does not survive a copy. So each rule travels as a test inside the product, and the proof breaks the rule on purpose to see that the test notices.

| rule | where it is enforced | test that travels | planted break that must turn it red |
|---|---|---|---|
| Links, never numeric codes | the sign-in and reset modules know only random tokens of 128 bits or more, stored hashed, used once | the token tests of CLK-88, 196 and 470, plus one that refuses a short numeric secret made in `src/server` | replace the token with six digits |
| Tokens are verified, never only decoded | the session is read through one function | `token-decoding.test.ts` (CLK-468) | decode a token by hand in an action |
| Roles are read on the server, again inside the change | `getContext()`, `lockMembers()`, `can()` | `current-role.test.ts`, `roles-matrix.test.ts`, `action-auth.test.ts` | take the role from the form |
| Each module is on or off in one typed place, and off means refused | `src/config/`, asked by the server | `sign-in-methods.test.ts`, and for each module with a switch: call its route while it is off | hide the button, leave the route open |
| Every row belongs to a workspace | the schema and the data access files | `schema-workspace-id.test.ts`, `data-access-boundary.test.ts`, `session-isolation.spec.ts` | a product table without a workspace column |

Three conditions make this worth something:

- **The tests must find the new product's own code**, not a list of Hourglass files. A test that reads a fixed list stays green in a new product because it looks at nothing. Each of them must also fail when it finds nothing to check.
- **The product can't drop them quietly.** They are in the module's file list, so the product's own module check goes red when one is missing.
- **The planted breaks run in the nightly check**, on a throwaway copy, each time a commit is proved. They are not shipped to the product.
