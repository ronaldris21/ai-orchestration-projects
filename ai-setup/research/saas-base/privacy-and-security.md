# Privacy and security baseline for a small SaaS (January 2027)

For a SaaS that stores names, emails and work hours, sold to teams.

**Not legal advice.** A lawyer should check the privacy notice, terms and DPA before the first sale. **Sources read 2027-01-01 (UTC).** "My proposal" marks a choice that no law text dictates.

Marks: **M** = must before the first paying customer. **S** = soon (first months). **L** = later.

## 0. Your role

| Data | You are | Meaning |
|---|---|---|
| Time entries, projects and member lists inside a customer's team | Usually **processor**; the customer is the controller | You act on their instructions; you need a DPA with each customer |
| Login account, billing, your own logs and marketing | **Controller** | You answer requests and publish a privacy notice |

This split is my reading of the usual SaaS case. Confirm it with a lawyer.

## 1. The laws

### GDPR ([official text](https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:02016R0679-20160504))

It applies to EU businesses, and to others that offer services to people in the EU or monitor them there (art. 3).

| Art. | What it asks |
|---|---|
| 5(1)(e) | Keep personal data no longer than needed |
| 12(3) | Answer requests within one month; may add two months for complex cases, telling the person |
| 13 | At collection say: who you are, purposes and legal basis, recipients, transfers abroad and their safeguard, retention, rights, right to complain, whether the data is required, automated decisions |
| 15 | Give access and a copy |
| 17 | Erase when no longer needed and in other listed cases; exceptions include legal duties and legal claims |
| 20 | Export in a structured, common, machine-readable format |
| 25 | Privacy by default: only the data needed |
| 27 | A non-EU seller covered by art. 3(2) names an EU representative, unless processing is occasional and low risk |
| 28 | Written contract with every processor; sub-processors controlled; return or delete data at the end |
| 30 | Written record of processing. The under-250-employees exemption does not cover processing that is not occasional, so keep one |
| 32 | Security fitting the risk: encryption, resilience, restore ability, regular testing |
| 33 | Controller tells the authority within **72 hours** of becoming aware, unless risk to people is unlikely. Processor tells the controller without undue delay. Record every breach |
| 34 | Tell affected people without undue delay when the risk is high |

Changes pending:

- A "Digital Omnibus" proposal would move 72 hours to 96 and change cookie rules. By mid-December 2026 it was **not adopted** ([status summary](https://grc.radiatus.com/blog/gdpr-digital-omnibus-changes), secondary). Build for 72 hours.
- Transfers to US vendors: the EU-US Data Privacy Framework was upheld by the General Court in September 2025; an appeal is pending ([summary](https://natlawreview.com/article/eu-us-data-transfer-pact-upheld-possible-appeal-awaits), secondary). Also have Standard Contractual Clauses in your vendor DPAs. [Commission page](https://commission.europa.eu/law/law-topic/data-protection/international-dimension-data-protection/eu-us-data-transfers_en).

### Mexico: Ley Federal de Protección de Datos Personales en Posesión de los Particulares

Yes, it was replaced: **new law published in the DOF on 20 March 2025**, in force the next day. The 2010 law is repealed. The authority is now the Secretaría Anticorrupción y Buen Gobierno, not INAI. Text: [Cámara de Diputados](https://www.diputados.gob.mx/LeyesBiblio/pdf/LFPDPPP.pdf); I read [this copy](https://sat.gob.mx/minisitio/ActividadesVulnerables/documentos/Normateca/Nacional/LFPDPPP.pdf), which has the original March 2025 text.

- **Not confirmed:** search results report a one-article reform on 14 November 2025 (about which procedural code fills gaps). I could not open the current official text.
- **Not confirmed:** no new regulation (Reglamento) was found. Secondary sources as of mid-2026 say the 2011 one still fills gaps.

| Art. | What it asks |
|---|---|
| 7 | Consent is the rule; tacit consent (notice given, no objection) is generally valid. Express for financial data |
| 9 IV | No consent needed for what is required to meet the legal relationship with the person |
| 15–16 | **Aviso de privacidad**: identity and address; data used, flagging sensitive data; purposes, marking those needing consent; options to limit use; how to exercise ARCO rights; how changes are announced. Online: a short version at collection with a link to the full one |
| 18 | Administrative, technical and physical safeguards, no weaker than for your own information |
| 19 | Tell affected people **immediately** about breaches that significantly affect their rights. No 72-hour rule to an authority found in the law |
| 20 | Confidentiality duty for everyone who handles the data |
| 21–26 | ARCO rights: access, rectification, cancellation, opposition |
| 24 | Cancellation means **blocking** first (kept only for liabilities, for the limitation period), then deletion; tell third parties who still process it |
| 29 | Name a person or team that handles requests |
| 31 | Answer within **20 business days**; carry out within **15 more**; each can be extended once |
| 35–36 | The notice says whether data is transferred to third parties; listed exceptions. Processors (encargados) are not "transfers" |
| 59 | Fines from 100 to 320,000 UMA, up to double for sensitive data |

The law has no portability right like GDPR art. 20 in the parts read. Offer export anyway.

### California (CCPA)

A for-profit that does business in California is a "business" if it meets **any** of these ([statute, 1798.140(d)](https://cppa.ca.gov/regulations/pdf/ccpa_statute.pdf)):

- Annual gross revenue over **$28,488,750** (from 1 January 2027; was $26,625,000) ([CPPA table](https://cppa.ca.gov/regulations/cpi_adjustment.html)).
- Buys, sells or shares the personal information of 100,000 or more consumers or households a year.
- Gets 50% or more of revenue from selling or sharing personal information.

A 1-to-50-team SaaS that sells no data is very unlikely to qualify. A customer that does qualify will want "service provider" contract terms from you: no selling or sharing, use only for their purpose, tell them about sub-processors (1798.140(ag)).

**Not checked:** California's separate online privacy policy law (CalOPPA, Bus. & Prof. Code 22575; the official page refused the request) and other countries, including Central American ones and other US states.

## 2. Checklist

### Delete my account

| Mark | Build |
|---|---|
| M | A request path: button, or a clearly published email. Confirm identity (re-enter password) |
| M | Delete: login, password hash, sessions, tokens, invitations, profile fields |
| M | Shared team data stays with the team: replace the person with "Former member" and remove the email; keep hours. My proposal. It is still personal data if someone can tell who it was, so say so in the notice |
| M | Last owner of a team must transfer ownership or delete the team first |
| M | Team deletion removes all its data, and is what you do when a contract ends (art. 28) |
| M | Keep only what law requires (invoices, and what is needed for legal claims), separate and blocked from normal use |
| S | Grace period of 30 days with cancel (my proposal). It must fit inside the legal answer deadlines, so confirm the request at once and say the date |
| S | Backups: do not edit them; they expire (35 days). Keep a list of deleted IDs and apply it again after any restore. State this in the notice. My reading: the texts read do not speak of backups |
| S | Tell your processors to delete where they hold a copy (email logs, error reports) |

Invoices: Mexico's tax code art. 30 generally asks for **5 years** of accounting records; commercial law may ask **10** ([secondary source](https://mley.mx/CFF/articulo/30/), [another](https://contadormx.com/conservar-la-contabilidad-plazos/)). **Confirm with an accountant.**

### Export my data

| Mark | Build |
|---|---|
| M | A way to answer within the deadlines, even if it is a tested script you run |
| M | JSON or CSV: profile, memberships, own time entries, and what the notice promises |
| M | A person gets their own data, not teammates'; a team admin can export the team |
| S | Self-service button; re-authenticate; download link expires; rate limit |

### Retention table (my proposal; publish it)

| Data | Keep |
|---|---|
| Account and team data | While the account or contract is active |
| Deleted account or team | 30-day grace, then erased |
| Point-in-time history | 7 days |
| Encrypted nightly dumps | 35 days |
| Sessions | Up to 30 days |
| Password reset links | 1 hour, single use |
| Invitations | 14 days |
| App logs and error reports | 30 days |
| Audit log | 12 months |
| Email delivery logs | Provider's 30 days |
| Invoices and tax records | 5 to 10 years, per accountant |
| Request and breach register | 5 years |

Marks: **M** write the table and expire sessions and tokens; **S** automate the rest with the cleanup timer.

### Privacy policy and terms

| Mark | Item |
|---|---|
| M | Privacy notice with every item in GDPR art. 13 and Mexican art. 15, in Spanish (for Mexico, my advice) and English, linked from sign-up |
| M | Terms of service: who the seller is; the service; price, billing, renewal, cancellation, refunds; acceptable use; customer owns its data; export and deletion at the end; availability and support; liability limit; changes and notice; law and courts. Usual contents, not drawn from a statute; have a lawyer check consumer and e-commerce rules |
| M | Customer DPA with what art. 28 lists: instructions, confidentiality, security, sub-processors and notice of changes, help with requests and breaches, delete or return, audits |
| M | Minimum age in the terms (business users, 18+: my proposal). GDPR art. 8 sets 16 for consent-based online services, which countries may lower to 13 |
| S | Version and date each document; record who accepted which |

### Sub-processors

| Mark | Item |
|---|---|
| M | Public list: name, purpose, data, country. For option B1 in hosting.md: Railway (app), Neon/Databricks (database), Resend (email), Sentry (errors), Cloudflare (backups), plus the payment processor |
| M | Accept and file each DPA: [Railway](https://railway.com/legal/dpa), [Neon](https://neon.com/faqs/neon-dpa-gdpr-compliance), [Resend](https://resend.com/legal/dpa); Sentry and Cloudflare from their legal pages (current versions not checked) |
| M | Record of processing (art. 30): one table is enough |
| S | Way to announce new sub-processors and let customers object |

### Cookie notice

**With only a strictly necessary session cookie, no consent banner is needed in the EU** on this basis: storing or reading on the device needs consent *except* when strictly necessary for a service the user asked for ([ePrivacy art. 5(3)](https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:02002L0058-20091219)). The [EU regulators' opinion 04/2012](https://ec.europa.eu/justice/article-29/documentation/opinion-recommendation/files/2012/wp194_en.pdf) adds:

- Session login cookies and login-security cookies are exempt.
- A login cookie that **survives closing the browser is not** exempt by itself. Use a "Keep me signed in (uses a cookie)" checkbox.
- Any analytics, ads or third-party script changes the answer.

| Mark | Item |
|---|---|
| M | Describe the cookie in the privacy notice; add the checkbox if the cookie is persistent |
| L | Consent banner, only if you add non-essential cookies |

National rules differ by EU country (not checked).

### Breach and requests

| Mark | Item |
|---|---|
| M | One-page runbook: who decides, how to cut access and rotate secrets, 72-hour clock, tell customers (as processor) without undue delay, Mexican art. 19 notice, breach log |
| M | A published privacy email and a named person (art. 29 Mexico); a request log with due dates |
| S | EU representative, if you sell to the EU from outside it (art. 27). Decide **before** the first EU customer |

## 3. Security

### Disk encryption or encrypting columns?

Disk or host encryption protects against stolen drives. It does **not** protect once the system is running: anyone with database access reads plain text ([Postgres 18](https://www.postgresql.org/docs/18/encryption-options.html)). So encrypt in the app only what is dangerous if the database leaks and that you never search on.

| Field | Treatment | Mark |
|---|---|---|
| Passwords | Hash, never encrypt | M |
| Session, reset and invite tokens | Store only a SHA-256 of a long random token | M |
| TOTP secrets, third-party API keys, OAuth refresh tokens, webhook secrets | Encrypt in the app (AES-256-GCM) | M when the feature exists |
| Backup dump files | Encrypt before upload | M |
| Bank or government ID numbers, health data | Do not collect. If ever needed, encrypt | M (rule) |
| Names, emails, hours, project notes | Host encryption + access control. Encrypting them breaks search and reports and adds little | - |

Keys ([OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet.html)):

- **M**: random 256-bit key in the host's secrets, never in the database or repository; a separate offline copy; a different key per environment.
- **M**: store a key version with each encrypted value, so two keys can work at once.
- **S**: written rotation (on suspected leak, and on a set schedule), with a script that re-encrypts. Keep old keys while any backup needs them.
- **L**: a managed key service with envelope encryption.

Column encryption does not help if the attacker controls the app server, which holds the key.

### Sign-in and sessions

| Mark | Item | Source |
|---|---|---|
| M | Argon2id, at least 19 MiB, 2 iterations, parallelism 1 | [OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) |
| M | Minimum 15 characters without a second factor (8 with), allow 64+, no composition rules, no forced periodic change, block common and leaked passwords, allow paste | [NIST 800-63B-4](https://pages.nist.gov/800-63-4/sp800-63b.html) |
| M | Cookie `__Host-`, `Secure`, `HttpOnly`, `SameSite=Lax` or `Strict`; new session ID at login and privilege change; server-side logout; revoke all on password change | [OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html) |
| M | Server-side expiry: at most 30 days overall, plus an idle limit (length is your choice) | NIST, OWASP |
| M | Two-factor login on **your own** accounts: host, database, DNS, email, repository | my proposal |
| S | Passkeys or TOTP for users, required for team owners; recovery codes | my proposal |
| L | Single sign-on | |

### App and database

| Mark | Item |
|---|---|
| M | Check login **and** permission inside every server action and route: actions can be called directly with a POST. Validate input; return only needed fields ([Next.js](https://nextjs.org/docs/app/guides/data-security)) |
| M | Every query scoped by team, with tests proving team A cannot read or write team B |
| M | Least privilege: the app's database role is not owner or superuser and has no `BYPASSRLS`; a separate role migrates. On Neon create it with SQL ([why](https://neon.com/docs/manage/roles)) |
| M | Rate limits on sign-in, sign-up, reset, invite and export, per account and per IP; no more than 100 consecutive failures per account (NIST ceiling; set far lower) |
| M | Headers: HSTS, `X-Content-Type-Options: nosniff`, `frame-ancestors 'none'`, `Referrer-Policy: strict-origin-when-cross-origin`, a restrictive `Permissions-Policy` ([OWASP](https://cheatsheetseries.owasp.org/cheatsheets/HTTP_Headers_Cheat_Sheet.html)). Add HSTS `preload` only when sure: it is hard to undo |
| S | Strict Content-Security-Policy (report-only first) |
| S | **Row-level security** as a second wall ([Postgres 18](https://www.postgresql.org/docs/18/ddl-rowsecurity.html)). Do it early: retrofitting is harder |
| S | Audit log, append-only: sign-ins and failures, password, 2FA and role changes, invites, exports, deletions, your own support access. No secrets in it |

Row-level security traps:

- Superusers and `BYPASSRLS` roles skip it; the table owner does too unless `FORCE ROW LEVEL SECURITY`.
- With it on and no policy, nothing is visible.
- Unique and foreign-key checks bypass it and can reveal that a key exists.
- With a transaction pooler, set the team with `set_config(..., true)` inside the transaction, or it can leak to another request ([Neon](https://neon.com/docs/connect/connection-pooling)).
- Dumps: make sure the backup role sees all rows.

### Code, backups and the yardstick

| Mark | Item |
|---|---|
| M | Dependency alerts on (Dependabot alerts are in all plans) and secret scanning with push protection: free for public repositories; private ones need a paid add-on ([GitHub](https://docs.github.com/en/get-started/learning-about-github/about-github-advanced-security)). For private repositories run an open-source scanner in CI (my proposal) |
| M | Lockfile, dependency audit in CI, patch critical issues fast |
| M | PITR on, nightly encrypted off-site dump, **one full restore tested** before launch |
| S | Monthly restore test with the time taken written down; state how much data you can lose and how fast you return |
| M | Review against [OWASP ASVS 5.0.0](https://asvs.owasp.org/) **level 1**; write down what does not pass |
| S | Level 2 for authentication, sessions, access control and data protection |
| L | Full level 2; outside penetration test |

ASVS level definitions and requirement lists were not read here. Take them from the standard itself. Passing it is not a certificate.

## Open points for the owner

1. Who is the seller, and in which country?
2. Will you sell to the EU or to California? (drives art. 27, transfer terms)
3. Lawyer review: notice, terms, DPA. Accountant: invoice retention.
4. Open the official Mexican text to confirm the November 2025 reform and whether a new regulation exists.
