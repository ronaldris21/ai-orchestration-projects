# Billing

Knows which plan a workspace is on, and keeps a copy of its subscriptions at a payment provider. It knows nothing about the product it runs in, and only an adapter knows its provider: `boundary.test.ts` fails when that changes.

Here so far: the rules, the settings and the interface of a provider. The tables come next (CLK-456), then the events (CLK-457) and the providers (CLK-458, CLK-462).

| file | what it does |
|---|---|
| `src/lib/billing/types.ts` | The words: catalog, plan, price, subscription |
| `src/lib/billing/plan.ts` | `planState`: which plan a workspace is on, and what to tell its owner. Pure, also for client components |
| `provider.ts` | `Provider`: what an adapter has to be able to do |
| `settings.ts` | `readBillingSettings`: `off`, `fake` or `stripe`, or an error that names the wrong setting |

## Rules
- The provider is the record. Our copy changes only to what the provider's API answers, never to what an event says.
- A workspace from before the catalog's `legacyBefore` keeps everything for good. While it is `null`, that is every workspace. If it also has a subscription that can be charged, `planState` still says so.
- A plan limits what can be added. It never removes anything or anybody.
- No column, log line or error holds a card, an address, a name, or the provider's own text.
- The folders import only what `boundary.test.ts` lists, and never read the environment: the app passes it in.

## Take it to another product
1. This folder, `src/lib/billing/`, and `src/lib/money/` for the currencies.
2. `src/db/schema/billing.ts` and its migration.
3. A `plan.ts` of your own: it reads the environment, says where the test provider is allowed, and knows your workspaces.
4. A `config/billing.ts` of your own: plans, prices and what each plan gives.
