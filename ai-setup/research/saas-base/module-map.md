# Module map: Hourglass as a base for other products

Architect, 2027-01-01, second version. Read from the code on `origin/dev` at `ca1edee4`; nothing was run. Paths are under `projects/hourglass/src/` unless stated. Goal of the owner: a "SaaS maker". A new product starts with accounts, teams, email, privacy and payments, and only its own part is written. Building the same thing twice is the mistake to avoid.

## The modules

Kind: **in** = always part of a new product. **switch** = comes along, turned on or off. **out** = can really be left out. **own** = each product's own.

| Module | Kind | State | Tickets |
|---|---|---|---|
| Accounts: sign-up, password, sessions, profile, login limits | in | exists; forgotten password planned | CLK-196 |
| Sign-in methods: Google, link by email, confirmed address | switch, in `config/sign-in.ts` | being built and planned | CLK-468, 469, 470, 88 |
| Workspaces and roles | in | exist; handing over and deleting planned | CLK-472, 444 to 446, 449 |
| Invites | in | exist as a link | CLK-472, 88 |
| Email | in | being built | CLK-452 |
| Privacy: export, account deletion | in | CSV exists, the rest planned | CLK-447, 448, 450 |
| Legal pages | in | being built | CLK-451 |
| App shell, design tokens, tables, dialogs | in | exist | none |
| Error log, health | in | exist | none |
| Jobs | in | one timer today, a small runner planned | CLK-471 |
| Checks: CI, previews, throwaway databases, migration rules | in | exist | CLK-474 |
| Landing and pricing page | out | exists; words and pictures in one file | none |
| Billing | switch, later out | being built | CLK-456 to 466 |
| Audit log | in, when built | planned | CLK-191, 192 |
| Deploy pipeline | own, for now | exists for Docker on one Mac | after the hosting decision |
| Admin view across customers | none | missing | later |
| Time tracking: entries, timesheet, calendar, reports, rates, clients, projects, tags | own | exists | none |

## What ties the base to time tracking

The first version of this page named five knots. Measured import by import there are more, all small: **39 imports from 22 base files**, and two columns.

- **General things that live in a product file:** the transaction type, name search, date helpers, CSV writing, toasts, the row-action hook.
- **Choices a product makes, written into base code:** the home page after login, the menu, the duration preference, the header's timer, the settings cards, the jobs.
- **Two product columns on base tables:** `user.duration_format`, `workspaces.currency`.

CLK-471 cuts them in three parts without changing behavior or data. A test lists the base files and refuses an import of a product file. What a product fills in then sits in one folder, `config/` (home page, menu, roles, sign-in, extra preferences, places in the base pages, jobs, ports, plans), plus one file for its own columns.

## How a new product is made

1. **Each module has a small file** (CLK-473): what it gives, its files, tables, settings by name, what it needs, whether it can be switched or left out, and what only a person can supply. A test compares these files with the code. A page is generated from them.
2. **A script makes the product** (CLK-475) from a commit of Hourglass and a file with answers. `templates/saas-next/` holds only what Hourglass can't give: the first versions of the files in `config/`, an empty home page, two databases. A file there can't take the place of a base file, so it can't become a second copy.
3. **A check proves it**, every night and before use: make one product with everything and one with as little as possible, install, build, run their tests, compare the tables with Hourglass's. Products are made only from a commit that passed.
4. **Kickoff asks** (CLK-476). It first lists the modules and the repository's other products, then asks seven questions in one round: the product in a sentence, extra modules, sign-in, free or paid, roles, languages and countries, data that needs care. Each but the first has a default; defaults taken are listed in a note for the person.

**First version, modestly:** only the landing page can be left out at once, billing as soon as it is finished. Everything marked "in" is always there. No deploying, no other languages, same packages for all.

CLK-455 stays for products without a template (another language, a command-line tool): a small pipeline and neutral templates. Its Next.js and Postgres preset moved to CLK-475, so there is one source.

## Roles

Today: owner, admin and member, always read from the database, and read again inside the transaction of a change. That stays. CLK-472 puts roles, their names on screen and what each may do in one typed file; the code then asks for a permission ("may manage the team") instead of a role name. Hourglass's roles and its database don't change.

## Order that gives a usable base soonest

| step | ticket, part | base | needs | can run beside |
|---|---|---|---|---|
| 1 | CLK-471 part 1: moves and the boundary test | dev | CLK-400 merged | CLK-85, 88a, 444, 452 |
| 2 | CLK-473 part 1: format of the module files | dev | step 1 | everything |
| 2 | CLK-476 part 1: read the catalogue, ask | main | step 2's format, CLK-453 | everything |
| 3 | CLK-471 part 2: choices into `config/` | dev | CLK-379, CLK-88 part a | CLK-472 part 1 |
| 3 | CLK-472 part 1: invites in their own file | dev | step 1, CLK-88 part a | CLK-471 part 2 |
| 4 | CLK-471 part 3: places and jobs | dev | CLK-444, CLK-452 part 3 | CLK-472 part 2 |
| 4 | CLK-474 part 1 (after CLK-85), then part 2 | dev | step 3 | CLK-471 part 3 |
| 5 | CLK-473 parts 2 and 3 | dev | step 4 | CLK-474 |
| 6 | CLK-475 parts 1, 2, 3 | dev | step 5; part 2 also needs CLK-472 part 2 | product work |
| 7 | CLK-476 part 2, then a real small product | main | step 6 | n/a |

No part has a migration. Each is at most about 400 changed lines. Email, sign-in, privacy and billing go on meanwhile: each gets its module file in the PR that builds it, or in CLK-473 part 2.

## Decided, with the reason

- **A template, not a package.** The modules are tables, pages, server actions and styles, which don't travel well in a package, and one consumer doesn't show what varies. A clean branch would age: nothing builds it.
- **A product owns its code.** Price: a later fix doesn't arrive by itself. Each product records the commit it came from, so an agent can carry a fix across. A module that a second product has taken over three times unchanged is ready to become a package.
- **Customers don't define roles.** No product asks for it, and the permission checks of CLK-472 are the first step if one does.

**How to know it works:** a second, small product made this way has sign-up, a team, an invite, an email in the local mailbox and green checks before it has a feature of its own.

## Not decided here

Where products are hosted, which decides the shape of their deploy; the payment provider; the seller's legal details. All three need the owner.
