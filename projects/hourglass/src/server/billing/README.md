# Billing

Knows which plan a workspace is on, and keeps a copy of its subscriptions at a payment provider. It knows nothing about the product it runs in, and only an adapter knows its provider: `boundary.test.ts` fails when that changes.

Here so far: the rules, the settings, the interface of a provider, our copy of the subscriptions, the adapter for Stripe (CLK-462), the inbox for its events and the worker that handles them (CLK-457), starting a purchase, and the test provider (CLK-458), whose pages come next.

| file | what it does |
|---|---|
| `src/lib/billing/types.ts` | The words: catalog, plan, price, subscription |
| `src/lib/billing/plan.ts` | `planState`: which plan a workspace is on, and what to tell its owner. Pure, also for client components |
| `provider.ts` | `Provider`: what an adapter has to be able to do |
| `settings.ts` | `readBillingSettings`: `off`, `fake` or `stripe`, or an error that names the wrong setting |
| `providers/stripe.ts` | `stripeProvider(settings)`: the calls, and Stripe's answers in our words |
| `providers/stripe-http.ts` | One request to Stripe: host, version, time limit, error codes |
| `providers/stripe-webhook.ts` | Whether an event is signed by Stripe, and which subscription it is about |
| `checkout.ts` | `beginCheckout` and `beginPortal`: one page that can be paid at a time for a workspace, and only an address over https or on the app's own origin is answered |
| `providers/fake.ts` | `fakeProvider`: the test provider. Its own records, no money, and events signed with a secret of the process |
| `store.ts` | `takeTicket`, `saveSubscription`, `subscriptionsOf`: our copy. Take a ticket **before** asking the provider, and keep no transaction open while it answers |
| `sync.ts` | `syncSubscription`: asks about one subscription and keeps the answer. The only way our copy changes |
| `inbox.ts` | `receiveWebhook` stores a signed event once. `handleDue` asks about it later, waits longer after each failure, and gives up after ten |
| `worker.ts` | `startBillingWorker`: runs the jobs one after another |
| `attention.ts` | `checkInbox`: reads the numbers, and logs `billing_attention` when a person has to look. `billingHealth`: `ok` or not, for the public health answer |
| `index.ts` | What the rest of the app may use |

## Rules
- The provider is the record. Our copy changes only to what the provider's API answers, never to what an event says.
- A missing answer, "it doesn't exist" or a purchase we don't know never ends a plan. It is logged, and the provider can send that event again.
- A workspace from before the catalog's `legacyBefore` keeps everything for good. While it is `null`, that is every workspace. If it also has a subscription that can be charged, `planState` still says so.
- A plan limits what can be added. It never removes anything or anybody.
- A workspace has one open checkout, a row in `billing_open_checkouts`. Closing it deletes that row, after the provider has closed a page somebody has. `confirming` and `replaced` are answers the page needs words for.
- A checkout whose request to the provider failed is closed, and its own row never deleted: the request may have arrived, and what is paid there has to find its workspace.
- No column, log line or error holds a card, an address, a name, or the provider's own text.
- The folders import only what `boundary.test.ts` lists, and never read the environment: the app passes it in.

## Take it to another product
1. This folder, `src/lib/billing/`, `src/lib/money/` for the currencies, and `src/lib/own-path.ts` with `src/lib/input.ts` for the way back.
2. `src/db/schema/billing.ts` and its migration.
3. A `plan.ts` of your own: it reads the environment, says where the test provider is allowed, picks the provider, starts the jobs, and knows your workspaces.
   A route for the webhook too (`src/app/api/billing/webhook/`): open to callers without a session, for its raw body.
4. A `config/billing.ts` of your own: plans, prices and what each plan gives.

Without the test provider, leave out `providers/fake.ts`, its line in `index.ts` and `src/db/schema/billing-fake.ts` with its migration.
