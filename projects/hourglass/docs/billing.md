# Billing: how the app charges, and what happens when something fails

The design of the billing module, for whoever reviews it, operates it or takes it into another product. How to turn a
provider on is in `docs/operations.md`; the threat table is in `docs/security.md`. Both grow with the code.

**State on 2027-01-01.** Nothing is sold, no provider is configured in any environment, and no request has gone to Stripe,
not even in test mode. Prices and plans in the code are placeholders.

| ticket | part | state |
|---|---|---|
| CLK-456 | rules, tables, the interface every provider fits | built |
| CLK-457 | receive signed events, bring our copy up to date | built |
| CLK-458 | a local test provider with its own payment page and portal | being built: the provider and starting a purchase; no page yet |
| CLK-459 | the "Plan" page for the owner of a workspace | planned |
| CLK-460 | a plan's limit on people | planned |
| CLK-461 | read-only when a plan has ended and the team is over the limit | planned |
| CLK-462 | the Stripe adapter | built, and connected for events; it is used only where the provider is configured |
| CLK-463 | paid seats follow the team | planned |
| CLK-464 | the daily check against the provider | planned |
| CLK-465 | a deleted workspace stops paying | planned |
| CLK-478 | a run by hand against Stripe's test mode | waits for a test key and a plan |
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

Four tables in our Postgres. None has a column for a card, a name, an email address or the content of an event.

| table | holds | why |
|---|---|---|
| `billing_checkouts` | workspace, price, seats, trial days, when it was opened and closes, the provider's own id for it | its random id is the reference the provider gives back; that is how we know whose payment it is |
| `billing_open_checkouts` | workspace, checkout | the one checkout of a workspace that can still be paid, or was paid and isn't in our copy yet. The workspace is the key, so the database refuses a second one |
| `billing_subscriptions` | the provider's subscription and customer ids, status, price, seats, amount per seat, currency, month or year, dates | the copy the app reads |
| `billing_events` | event id, type, the id of its subscription, dates, tries, outcome | handle each event once, and try again what failed |

The ids tie a row to a customer at the provider, so a privacy page has to name them. How long rows stay (CLK-464): finished
events 90 days, checkouts 30 days, ended subscriptions without a workspace 90 days; the others stay with their workspace. A checkout
that is still open stays, and a live subscription whose workspace is gone stays until it has ended, plus the 90 days. The
test provider (CLK-458) has a table of its own, which is always empty in production.

Keys and the webhook secret are settings of each environment, never in the database or the repository. When a workspace is
deleted its subscription row stays, without a workspace: if it went too, a card could be charged with nobody here knowing.

## What goes to the provider

| sent | when |
|---|---|
| the owner's email address | opening the payment page |
| the provider's own price id, the trial days, our random reference, when the page closes | opening the payment page |
| how many people are in the workspace (a number) | paying, and when the team changes |
| the addresses to come back to | opening the payment page or the portal |
| the provider's own customer and subscription ids | every later request |
| "don't renew" | a workspace is deleted |

**Never sent:** time entries, projects, clients, rates, reports; names or addresses of other members; the workspace's name or
id; passwords or sessions. **Collected by the provider itself, never reaching the app:** the card, the payer's name, a billing address.
Whoever runs the account can see the name, the address and the card's last digits in the provider's dashboard.
Invoices, card changes and cancelling are in the provider's portal.

## Doing something twice

**Our requests**

| request | what makes a repeat harmless |
|---|---|
| open a checkout | the reference is the `Idempotency-Key`: the same key gives the same page |
| two presses at once, same price, seats and trial | an advisory lock per workspace: the second finds the first one's checkout |
| a press for something else, or with under 10 minutes left | the earlier page is closed at the provider first. Only then is there a new one |
| a live subscription exists when a checkout is opened | refused |
| change seats | the total is sent, not "+1"; no key, because a key would repeat a stored failure for a day. A seat bought in the middle of a paid year counts once it is paid: a declined card leaves the year as it was |
| don't renew | a fixed value |

A workspace has **one page at a time that can be paid**. A monthly page in one tab and a yearly one in another can't both be
paid: opening the second closes the first. What can happen on the way:

| closing the earlier page | answer |
|---|---|
| it is closed | the new page |
| it was paid already | no new page. We ask for the subscription at once: `already_subscribed`, or `confirming` while we don't have it |
| the provider fails | `provider_failed`, no new page, and the earlier one still works. Not being able to buy for a moment is better than paying twice |
| the provider says it doesn't exist | the same until 24 hours after the page's hour, then it is given up with an error line: a wrong key says this too |
| another press closed ours while we were asking for it | `replaced`: our page is closed and its address is never shown |

An address is shown only after its checkout is stored as open. What is left: a subscription made by hand in the provider's
dashboard. The daily check reports a workspace with two.

A checkout whose request failed is **closed, not deleted**. Two presses share one key, and the second can be refused while the
first is still opening a page that will be paid. Without the row that payment would belong to nobody.

**Their events**

- The event's id is the primary key. A repeat of one that waits or was applied is answered with 200 and changes nothing.
- One that came to nothing (ten failed tries, or a subscription nobody knew) is tried again when it is sent again. That is the
  repair by hand: "Resend" in the provider's dashboard.
- Workers reserve events with `for update skip locked`, so two processes never take the same one.
- A reservation ends after two minutes, so an event is picked up again when a process stops half way.

## The signature

`POST /api/billing/webhook/<provider>` is public, so the checks come in this order:

1. the configured provider only (otherwise 404), at most 256 KB (otherwise 413);
2. HMAC-SHA256 over the exact bytes, compared in constant time; several signatures may be present while a secret is changed;
3. at most 5 minutes old, so a recorded event can't be sent again later;
4. only now the content is parsed, and only id, type, date, subscription and "test or live" are read;
5. test events are refused in production, and live ones everywhere else.

A bad signature gives 400 and leaves no row. A database failure, or a signed event in a shape we don't know, gives 500, so the
provider sends it again.

## Order and retries

The provider doesn't promise an order. Before asking, we take a number from a sequence; an answer is written only if its number
is higher than the one already stored. An answer that arrives late is dropped. No transaction is open during the request.

When the provider doesn't answer: tries after 1, 5, 15 and 60 minutes, then every 3 hours, ten tries in about 16 hours. Then
an error line with the ids, and `billing_attention`, the one event name that a person is told by. `/api/health` is public and
says only whether billing is all right. The daily check repairs what is left. When we don't answer, Stripe sends a live
event again for up to three days.

## When something fails

In doubt the customer keeps the plan. Keeping one too long is the smaller mistake.

| what happens | what the app does |
|---|---|
| a payment fails | the plan stays 21 days, with a sentence and the date. Stripe retries for about 14 days by default and could end the subscription before our 21, so set its retries to one month |
| it is paid in that time | back to normal; a later failure starts a new 21 days |
| the owner cancels | the plan stays until the end of what was paid |
| the plan ended and the team is over the limit | everything can be read and exported; new work and changes are refused; stopping a timer, deleting and removing people still work; nothing and nobody is removed by us |
| the provider is down at checkout | "The payment page didn't open. Nothing was charged." |
| an event is lost for good | the daily check finds the difference and asks |
| a wrong key answers "doesn't exist" for everything | no plan changes; it is counted and logged |
| somebody joins or leaves | the provider has the new total in about 10 minutes, or is asked again after 1 hour (24 hours when the card was declined); joining never waits for it |
| a monthly page is open and the yearly one is asked for | the monthly page is closed first, so only one can be paid |
| a workspace has two live subscriptions, one made by hand | both are charged; the daily check reports it, and a person refunds one |
| a workspace is deleted | in about 5 minutes the subscription is set not to renew, tried until it works |
| a payment with a reference we don't know | nothing changes; an error line every day until a person has looked |

## Customers from before the start date

A date in the code says from when we sell. A workspace created before it keeps everything, with no limit and nothing to pay.
The date is empty now, so that is every workspace. Once set it can only move later, and a test watches it. No existing row is
changed. Removing the provider's setting gives everybody everything.

**Neither of the two stops a charge.** If the date moves later, a workspace that already pays becomes an early customer and its
subscription goes on until the owner cancels it. If the setting is removed, every subscription goes on at the provider. Whoever
does either must end or refund those subscriptions in the provider's dashboard.

## How it is tested

| file | what it proves |
|---|---|
| `src/lib/billing/plan.test.ts` | the rules: which plan a copy gives, grace, customers from before the date |
| `tests/integration/billing-store.test.ts` | the tables, and that an older answer never replaces a newer one |
| `tests/integration/billing-inbox.test.ts` | events against a real Postgres: twice, out of order, two processes, provider down |
| `tests/integration/billing-webhook-route.test.ts` | the public address and `/api/health`: what they answer, and that an unsigned request makes no query |
| `tests/integration/billing-stripe.test.ts` | the same address with Stripe's signature, from the event to the plan, with made-up answers |
| `tests/integration/billing-checkout.test.ts` | starting a purchase and opening the portal: two presses, a failing provider, only a safe address |
| `tests/integration/billing-one-page.test.ts` | one page that can be paid: the other price, the same moment, paid meanwhile, the provider down |
| `tests/integration/billing-fake.test.ts` | the test provider: every step, and our copy after each |
| `src/server/billing/providers/stripe*.test.ts` | the exact requests we would send, the answers, the signature |
| `src/server/billing/boundary.test.ts` | no other part of the app reads the provider or its tables |

CI never calls Stripe. The local test provider goes through the same signature, inbox and rules, so the whole loop runs in the
browser. The Stripe adapter is tested with hand-signed events and the answers in Stripe's documentation. A command run by hand
(CLK-478) goes through Stripe's test mode with its test card and test clock. It signs its own events, because Stripe can't reach
a private address: an event sent and signed by Stripe itself is first seen in the test purchase on a hosted address (CLK-466).

The last column has the test files that exist (`plan` is `src/lib/billing/plan.test.ts`). Where it is empty, or a browser part is missing, the file comes with the ticket.

| # | scenario | ends with | ticket | test file |
|---|---|---|---|---|
| S1 | Free, subscribe, payment page, back, Team in trial | the plan came from the event | 459 | |
| S2 | `?from=checkout` typed by hand | still Free | 459 | |
| S3, S4 | a good signature; forged, changed, 301 s old, wrong scheme | stored once; 400 and no row | 457, 462 | `billing-inbox`, `billing-stripe`, `stripe-webhook` |
| S5 | two secrets valid at once | accepted | 462 | `stripe-webhook` |
| S6 | the same event twice | one row, one request | 457, 462 | `billing-inbox` |
| S7, S8 | three events in all six orders; an old answer last | the latest state | 456, 457 | `billing-inbox`, `billing-store` |
| S9 | two processes, 20 events | each settled once | 457 | `billing-inbox` |
| S10 | two presses on Subscribe | one subscription | 458 | `billing-checkout`, `billing-fake` |
| S11 | the second of two requests fails, the first succeeds | the reference still resolves | 458 | `billing-checkout` |
| S12 | subscribe with a live subscription | refused | 458, 459 | `billing-checkout`, `billing-fake` |
| S13, S14 | provider down at checkout; while handling events | a sentence; growing waits, then a visible error | 457, 459 | `billing-inbox` (S14) |
| S15, S16 | a failed payment until day 22; recovery, and a second failure | lapsed; a fresh 21 days | 456, 459 | `plan`, `billing-store` |
| S17 | cancel, resume, cancel, end | the plan until its date, all data after it | 459 | |
| S18, S19 | people join and leave, also with the provider down | seats equal the team | 463 | |
| S20 | a workspace is deleted and purged | not renewed; the neighbour unchanged | 465 | |
| S21, S22 | a lost event; an empty list and only 404 | repaired; no plan changes | 464 | S22: `stripe`, `billing-inbox` |
| S23 | a made-up, missing or foreign reference | nothing changes | 457 | `billing-inbox` |
| S24 | member, admin, other workspace, signed out | refused | 458, 459 | |
| S25 | two people take the last place | one joins | 460 | |
| S26 | a customer from before the date | no limit, nothing to pay | 456, 459, 460 | `plan`, `billing-store` |
| S27 | marked values in every key, secret and error | in no log line or answer | 457, 462 | `billing-inbox`, `billing-stripe`, `stripe` |
| S28 | the test provider or a test key in production, a live key elsewhere | the boot stops and names the setting | 456, 462 | `settings`, `src/instrumentation.test.ts`, `src/server/plan.test.ts`; the mode of an answer or event: `stripe`, `stripe-webhook` |
| S29 | Stripe's test mode, by hand | the same copy as with the local provider | 478 | |
| S30 | the plan ended and the team is over the limit | every change is refused and writes nothing; reading, exporting, deleting and stopping a timer work | 461 | |
| S31, S32 | a monthly page, then the yearly one; both at the same moment | the first is closed first; one address works, the other press says `replaced` | 458 | `billing-one-page` |
| S33, S34 | paid while the other is asked for; paid in the last minute and the event is late | no second page | 458 | `billing-one-page` |
| S35 | the provider is down when closing | no new page, the earlier one works | 458 | `billing-one-page` |

## What is missing before real customers pay

| missing | why |
|---|---|
| who sells, and from which country | Stripe doesn't accept sellers everywhere |
| Stripe or a merchant of record such as Paddle | with Stripe we are the seller and owe the sales taxes; Paddle sells in its own name and files them. One more adapter and a public page of ours, same module |
| a public HTTPS address | the provider can't reach an app that answers only on one machine |
| one purchase in test mode on the hosted testing address (production refuses a test key) | the first time an event comes from Stripe, with Stripe's own signature |
| prices, currency, trial, start date | placeholders today |
| tax registrations | depend on the country |
| a refund policy | refunds are made by hand in the provider's dashboard |
| terms and privacy page | they must name the provider, the price, the renewal and how to cancel |
| emails before a trial ends and after a failed payment | some countries ask for the first one |
