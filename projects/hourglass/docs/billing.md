# Billing: how the app charges, and what happens when something fails

The design of the billing module, for whoever reviews it, operates it or takes it into another product. How to turn a
provider on is in `docs/operations.md`; the threat table is in `docs/security.md`. Both grow with the code.

**State on 2027-01-01.** Nothing is sold, no provider is configured in any environment, and no request has gone to Stripe,
not even in test mode. Prices and plans in the code are placeholders.

| ticket | part | state |
|---|---|---|
| CLK-456 | rules, tables, the interface every provider fits | built |
| CLK-457 | receive signed events, bring our copy up to date | the inbox and the sync are in review, the public address is being built |
| CLK-458 | a local test provider with its own payment page and portal | planned |
| CLK-459 | the "Plan" page for the owner of a workspace | planned |
| CLK-460 | a plan's limit on people | planned |
| CLK-461 | read-only when a plan has ended and the team is over the limit | planned |
| CLK-462 | the Stripe adapter | built, not connected to the app yet |
| CLK-463 | paid seats follow the team | planned |
| CLK-464 | the daily check against the provider | planned |
| CLK-465 | a deleted workspace stops paying | planned |
| CLK-478 | a run by hand against Stripe's test mode | planned |
| CLK-466 | start selling | waits for decisions |

States: *built* (on `dev`), *in review*, *being built*, *planned* (approved design, no code). Change the row in the PR that changes the fact.

## The idea in three sentences

1. The provider (Stripe first, Paddle possible later) holds the card and is the record.
2. We keep a copy, and the app decides what a workspace may do from that copy alone, so it works while the provider is down.
3. An event never changes the copy by itself: it makes us ask, and only the provider's answer is written.

```mermaid
sequenceDiagram
  participant O as Owner
  participant A as App
  participant S as Stripe
  O->>A: Subscribe
  A->>S: create a checkout page (Idempotency-Key = our reference)
  S-->>A: address of the page
  O->>S: pays on Stripe's page
  S->>A: signed event: "something changed"
  A->>S: how is this subscription now?
  S-->>A: active, 5 seats, paid until 14 Feb
  A->>A: write the copy, if no newer answer is there
  A-->>O: "Your plan is Team"
```

Coming back from the payment page proves nothing: it only changes the words to "Confirming your payment".

## What is stored, and where

Three tables in our Postgres. None has a column for a card, a name, an email address or the content of an event.

| table | holds | why |
|---|---|---|
| `billing_checkouts` | workspace, price, seats, trial days, when the page closes | its random id is the reference the provider gives back; that is how we know whose payment it is |
| `billing_subscriptions` | the provider's subscription and customer ids, status, seats, amount per seat, dates | the copy the app reads |
| `billing_events` | event id, type, date, tries, outcome | handle each event once, and try again what failed |

Keys and the webhook secret are settings of each environment, never in the database or the repository. When a workspace is
deleted its subscription row stays, without a workspace: if it went too, a card could be charged with nobody here knowing.

## What goes to the provider

| sent | when |
|---|---|
| the owner's email address | opening the payment page |
| the provider's own price id, the trial days, our random reference | opening the payment page |
| how many people are in the workspace (a number) | paying, and when the team changes |
| the addresses to come back to | opening the payment page or the portal |
| the provider's own customer and subscription ids | every later request |
| "don't renew" | a workspace is deleted |

**Never sent:** time entries, projects, clients, rates, reports; names or addresses of other members; the workspace's name or
id; passwords or sessions. **Collected by the provider itself, never seen by us:** the card, the payer's name, a billing address.
Invoices, card changes and cancelling are in the provider's portal.

## Doing something twice

**Our requests**

| request | what makes a repeat harmless |
|---|---|
| open a checkout | the reference is the `Idempotency-Key`: the same key gives the same page |
| two presses at once | an advisory lock per workspace: the second finds the first one's checkout |
| a live subscription exists | refused |
| change seats | the total is sent, not "+1"; no key, because a key would repeat a stored failure for a day. A seat bought in the middle of a paid year counts once it is paid: a declined card leaves the year as it was |
| don't renew | a fixed value |

A checkout whose request failed is **closed, not deleted**. Two presses share one key, and the second can be refused while the
first is still opening a page that will be paid. Without the row that payment would belong to nobody.

**Their events**

- The event's id is the primary key. A repeat is answered with 200 and not handled again.
- Workers reserve events with `for update skip locked`, so two processes never take the same one.
- A reservation ends after two minutes, so an event is picked up again when a process stops half way.

## The signature

`POST /api/billing/webhook/<provider>` is public, so the checks come in this order:

1. the configured provider only (otherwise 404), at most 256 KB (otherwise 413);
2. HMAC-SHA256 over the exact bytes, compared in constant time; several signatures may be present while a secret is changed;
3. at most 5 minutes old, so a recorded event can't be sent again later;
4. test events are refused in production, and live ones everywhere else;
5. only now the content is parsed, and only id, type, date and subscription are read.

A bad signature gives 400 and leaves no row. A database failure gives 500, so the provider sends the event again.

## Order and retries

The provider doesn't promise an order. Before asking, we take a number from a sequence; an answer is written only if its number
is higher than the one already stored. An answer that arrives late is dropped. No transaction is open during the request.

When the provider doesn't answer: tries after 1, 5, 15 and 60 minutes, then every 3 hours, ten tries in about 16 hours. Then
an error line and a number in `/api/health`. The daily check repairs what is left. When we don't answer, Stripe sends a live
event again for up to three days.

## When something fails

In doubt the customer keeps the plan. Keeping one too long is the smaller mistake.

| what happens | what the app does |
|---|---|
| a payment fails | the plan stays 21 days, with a sentence and the date. Stripe retries for about 14 days by default and could end the subscription before our 21, so set its retries to one month |
| it is paid in that time | back to normal; a later failure starts a new 21 days |
| the owner cancels | the plan stays until the end of what was paid |
| the plan ended and the team is over the limit | everything can be read and exported; only new work is refused; nothing and nobody is removed |
| the provider is down at checkout | "The payment page didn't open. Nothing was charged." |
| an event is lost for good | the daily check finds the difference and asks |
| a wrong key answers "doesn't exist" for everything | no plan changes; it is counted and logged |
| somebody joins or leaves | the provider has the new total in about 10 minutes; joining never waits for it |
| a workspace is deleted | in about 5 minutes the subscription is set not to renew, tried until it works |
| a payment with a reference we don't know | nothing changes; an error line every day until a person has looked |

## Customers from before the start date

A date in the code says from when we sell. A workspace created before it keeps everything, with no limit and nothing to pay.
The date is empty now, so that is every workspace. Once set it can only move later, and a test watches it. No existing row is
changed. Removing the provider's setting gives everybody everything.

## How it is tested

| file | what it proves |
|---|---|
| `src/lib/billing/plan.test.ts` | the rules: which plan a copy gives, grace, customers from before the date |
| `tests/integration/billing-store.test.ts` | the tables, and that an older answer never replaces a newer one |
| `tests/integration/billing-inbox.test.ts` | events against a real Postgres: twice, out of order, two processes, provider down |
| `src/server/billing/providers/stripe*.test.ts` | the exact requests we would send, the answers, the signature |
| `src/server/billing/boundary.test.ts` | no other part of the app reads the provider or its tables |

CI never calls Stripe. The local test provider goes through the same signature, inbox and rules, so the whole loop runs in the
browser. The Stripe adapter is tested with hand-signed events and the answers in Stripe's documentation. A command run by hand
(CLK-478) takes the loop through Stripe's test mode with its test card and test clock.

| # | scenario | ends with | ticket |
|---|---|---|---|
| S1 | Free, subscribe, payment page, back, Team in trial | the plan came from the event | 459 |
| S2 | `?from=checkout` typed by hand | still Free | 459 |
| S3, S4 | a good signature; forged, changed, 301 s old, wrong scheme | stored once; 400 and no row | 457, 462 |
| S5 | two secrets valid at once | accepted | 462 |
| S6 | the same event twice | one row, one request | 457, 462 |
| S7, S8 | three events in all six orders; an old answer last | the latest state | 456, 457 |
| S9 | two processes, 20 events | each settled once | 457 |
| S10 | two presses on Subscribe | one subscription | 458 |
| S11 | the second of two requests fails, the first succeeds | the reference still resolves | 458 |
| S12 | subscribe with a live subscription | refused | 458, 459 |
| S13, S14 | provider down at checkout; while handling events | a sentence; growing waits, then a visible error | 457, 459 |
| S15, S16 | a failed payment until day 22; recovery, and a second failure | lapsed; a fresh 21 days | 456, 459 |
| S17 | cancel, resume, cancel, end | the plan until its date, all data after it | 459 |
| S18, S19 | people join and leave, also with the provider down | seats equal the team | 463 |
| S20 | a workspace is deleted and purged | not renewed; the neighbour unchanged | 465 |
| S21, S22 | a lost event; an empty list and only 404 | repaired; no plan changes | 464 |
| S23 | a made-up, missing or foreign reference | nothing changes | 457 |
| S24 | member, admin, other workspace, signed out | refused | 458, 459 |
| S25 | two people take the last place | one joins | 460 |
| S26 | a customer from before the date | no limit, nothing to pay, no query | 456, 459, 460 |
| S27 | marked values in every key, secret and error | in no log line or answer | 457, 462 |
| S28 | the test provider or a test key in production, a live key elsewhere | the boot stops and names the setting | 456, 462 |
| S29 | Stripe's test mode, by hand | the same copy as with the local provider | 478 |

## What is missing before real customers pay

| missing | why |
|---|---|
| who sells, and from which country | Stripe doesn't accept sellers everywhere |
| Stripe or a merchant of record such as Paddle | with Stripe we are the seller and owe the sales taxes; Paddle sells in its own name and files them. One more adapter, same module |
| a public HTTPS address | the provider can't reach an app that answers only on one machine |
| prices, currency, trial, start date | placeholders today |
| tax registrations | depend on the country |
| a refund policy | refunds are made by hand in the provider's dashboard |
| terms and privacy page | they must name the provider, the price, the renewal and how to cancel |
| emails before a trial ends and after a failed payment | some countries ask for the first one |
