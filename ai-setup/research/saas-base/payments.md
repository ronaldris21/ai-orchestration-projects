# Payments for a small per-seat SaaS sold worldwide (founder in Latin America)

Every page was read on **2027-01-01**. Prices are in USD unless marked. Marks used:
- **†** comes from a search-result summary of the linked page; the page itself was not opened. Check it before relying on it.
- **Not confirmed** means no primary source settled it.

## Short answer

Sell through **Paddle**, a merchant of record (MoR: the company that is legally the seller, so it owes the sales tax). Keep it behind an adapter. Lemon Squeezy is [closing](https://www.lemonsqueezy.com/blog/saying-goodbye-to-lemon-squeezy). Stripe's own MoR, Managed Payments, [does not accept sellers in any of the seven countries](https://docs.stripe.com/payments/managed-payments/eligibility.md).

## 1. Providers

### Where the seller can be

| Seller country | [Stripe](https://stripe.com/global) | [Stripe Managed Payments](https://docs.stripe.com/payments/managed-payments/eligibility.md) | [Paddle](https://www.paddle.com/help/start/intro-to-paddle/which-countries-are-supported-by-paddle) | [Polar payouts](https://polar.sh/docs/merchant-of-record/supported-countries) | Lemon Squeezy |
|---|---|---|---|---|---|
| Mexico | yes | no | yes | yes | closed to new stores |
| Honduras | no | no | yes | **no** | closed |
| Guatemala | no | no | yes | yes | closed |
| El Salvador | no | no | yes | yes | closed |
| Costa Rica | no | no | yes | yes | closed |
| Colombia | no | no | yes | yes | closed |
| Peru | no | no | yes | yes | closed |

- Paddle publishes an exclusion list; none of the seven is on it.
- Lemon Squeezy closed sign-ups in November 2026 and [stops processing on 2027-03-31](https://www.lemonsqueezy.com/blog/saying-goodbye-to-lemon-squeezy). Do not build on it.
- Way round the Stripe gap: [Stripe Atlas](https://stripe.com/atlas) forms a US company for founders anywhere ($500 once, $100 a year from year two, plus US state taxes and filings). A US seller can use Stripe and is on the Managed Payments country list. Tax effects in the founder's own country are **not confirmed**: ask an accountant.

### Payouts

| Provider | How the money arrives |
|---|---|
| Stripe Mexico | MXN to a Mexican bank account by [CLABE](https://support.stripe.com/questions/required-information-to-open-your-stripe-account-in-mexico) (18-digit bank account code). First payout [typically in 7–14 days](https://docs.stripe.com/payouts); then 3 business days once qualified; minimum 10 MXN |
| Paddle | [Monthly](https://www.paddle.com/help/manage/get-paid/when-and-how-do-i-get-paid): converted on the 1st, sent by the 15th; minimum $100; wire, Payoneer or a transfer service with bank details. [$15 SWIFT fee](https://www.paddle.com/help/manage/get-paid/is-there-a-fee-taken-for-payouts) when payout currency and bank country differ; up to 1.5% conversion margin if you take another currency than your balance |
| Polar | [Stripe Connect Express account](https://polar.sh/docs/features/finance/accounts)† in local currency. [$2 per month with a payout, plus 0.25% + $0.25 each; cross-border conversion 0.25% (EU) to 1%](https://polar.sh/resources/pricing)† |

### Fees on one monthly charge

Published rates:
- Stripe Mexico: [3.6% + MXN 3, +0.5% foreign card, +2% currency conversion](https://stripe.com/en-mx/payments/pricing), [Billing 0.7%, Tax 0.5%](https://stripe.com/mx/pricing), [IVA (VAT) on all Stripe fees](https://support.stripe.com/questions/taxes-on-stripe-fees-for-mexico-based-businesses).
- Paddle: [5% + 50¢](https://www.paddle.com/pricing). It asks sellers of products **under** $10 to contact it for a price.
- Polar: [5% + 50¢ on the free plan, +1.5% for non-US cards](https://polar.sh/docs/merchant-of-record/fees); paid plans from $20/month lower the rate.
- Managed Payments: [3.5% on top of processing](https://support.stripe.com/questions/managed-payments-pricing), plus Billing 0.7%. US processing: [2.9% + 30¢, +1.5% foreign card, +1% conversion](https://stripe.com/payments/pricing). With Stripe's local-currency pricing (Adaptive Pricing) the conversion fee is not charged.

Worked out (my arithmetic). Assumes a USD price, no sales tax added, and **18 MXN per USD (an assumption, not checked)**.

| Case | Fee on $10 | Fee on $50 |
|---|---|---|
| Paddle | $1.00 (10.0%) | $3.00 (6.0%) |
| Polar free plan, US card | $1.00 | $3.00 |
| Polar free plan, non-US card | $1.15 (11.5%) | $3.75 (7.5%) |
| Stripe Mexico, foreign card, converted to MXN | $0.85 (8.5%) | $3.57 (7.1%) |
| …with IVA at an assumed 16% on the fee | $0.99 | $4.14 |
| Stripe Mexico, Mexican card, MXN price | $0.60 | $2.32 |
| Managed Payments, US company, US card | $1.01 | $3.85 |
| Managed Payments, US company, foreign card | $1.16 | $4.60 |

- Stripe Mexico rows exclude Stripe Tax (+$0.05 / +$0.25) and the work of registering and filing taxes yourself.
- Paddle and Polar rows exclude payout costs.
- Polar and Managed Payments charge their percentage on the total **including tax** ([Polar](https://polar.sh/docs/merchant-of-record/fees), [Stripe](https://support.stripe.com/questions/managed-payments-pricing)). Paddle's tax basis is **not confirmed**.

### Who handles what

| | Stripe (you are the seller) | Managed Payments | Paddle | Polar |
|---|---|---|---|---|
| VAT / sales tax | You register and file; [Tax](https://docs.stripe.com/tax/filing)† calculates and helps | [Stripe, 80+ countries](https://docs.stripe.com/payments/managed-payments/how-it-works.md); the rest is yours | [Paddle](https://www.paddle.com/help/sell/tax/how-paddle-handles-vat-on-your-behalf)† | [Polar registers, files and pays](https://polar.sh/docs/merchant-of-record/introduction) |
| Buyer invoices | [You, 0.4% per paid invoice for Invoicing](https://stripe.com/mx/pricing) | [Stripe, sent as "Link"](https://docs.stripe.com/payments/managed-payments/how-it-works.md) | [Paddle; you must not issue one](https://paddle.com/legal/)† | Polar as seller; details **not confirmed** |
| Refunds | You | [You or Stripe; Stripe may refund within 60 days](https://docs.stripe.com/payments/managed-payments/how-it-works.md) | Paddle processes, [costs come out of your balance](https://paddle.com/legal/)† | [Fees not returned; Polar may refund within 60 days](https://polar.sh/docs/merchant-of-record/fees) |
| Disputes | You; [MXN 150 each in Mexico](https://stripe.com/en-mx/payments/pricing) | [Stripe answers; you still pay the dispute fee](https://docs.stripe.com/payments/managed-payments/how-it-works.md) | [Paddle; $20 fee, kept even if won](https://www.paddle.com/help/manage/risk-prevention/understanding-chargebacks-with-paddle)† | [$15, whatever the outcome](https://polar.sh/docs/merchant-of-record/fees) |

### Documents and identity checks

- **Stripe Mexico** ([list](https://support.stripe.com/questions/required-information-to-open-your-stripe-account-in-mexico)): website or profile, Mexican address, support phone, business description, business type (individual with business activity or company), legal name exactly as on the RFC (tax ID), MXN account, owners' RFC, birth date and home address. Stripe may also [ask for ID documents](https://support.stripe.com/questions/what-do-i-need-to-do-to-verify-my-stripe-account)†.
- **Paddle**: website review, then [identity: often checked in the background, otherwise government ID, proof of address and sometimes a liveness video](https://www.paddle.com/help/start/account-verification/what-is-identity-verification). Sole traders [skip business documents](https://www.paddle.com/help/start/account-verification/what-is-business-verification)†. The company document list is **not confirmed**.
- **Polar**: [passport, ID or licence plus selfie](https://polar.sh/docs/features/finance/accounts)†.
- **Mexico with an MoR**: how to book and invoice (CFDI) the MoR's payouts, and whether Stripe's invoices can serve as CFDI for Mexican buyers, is **not confirmed**. Accountant question.

## 2. What can be built and tested with no verified account

| Tool | Account needed? | Limits |
|---|---|---|
| Hand-signed webhook fixtures | none | Sign your own test bodies with a made-up secret using the [documented scheme](https://docs.stripe.com/webhooks); tests your handler, not Stripe |
| [stripe-mock](https://github.com/stripe/stripe-mock) | none | Stateless, canned answers, cannot simulate card declines |
| [Stripe claimable sandbox](https://docs.stripe.com/cli/sandbox) | **no account**, but an email address | Real test API; expires in 7 days unless claimed; 1,000 requests per 3 days, 50 per second |
| Paddle sandbox | [**sign-up required**](https://developer.paddle.com/build/tools/sandbox), no live verification | See below |
| Polar sandbox | [**sign-up required**](https://polar.sh/docs/integrate/sandbox) | Emails reach only your own members |

**Stripe without an account**
```
stripe sandbox create --email <address>     # logged out, no API key
stripe sandbox claim                        # optional, within 7 days
```
- It prints a test secret key, publishable key and claim link ([CLI reference](https://docs.stripe.com/cli/sandbox)). `--non-interactive` suits scripts. `--from-git` would send your git email and name to Stripe, so choose the address on purpose.
- Webhooks to localhost: [`stripe listen --all-snapshot --forward-to localhost:3000/api/billing/webhook`](https://docs.stripe.com/cli/listen). It prints a signing secret that stays the same across restarts.
- [Test clocks](https://docs.stripe.com/billing/testing) move time forward to test trial end, renewal and failed renewal.
- [Test cards](https://docs.stripe.com/testing): `4242 4242 4242 4242` succeeds; `…0002` declines; `…9995` no funds; `4000 0000 0000 3220` asks 3-D Secure; `…0341` saves, then fails when charged.
- **Not confirmed** (nothing was installed or run): that the temporary key allows test clocks, portal configuration and `listen`.

**Paddle, once someone signs up**
- [Test cards](https://developer.paddle.com/build/tools/sandbox): `4242…4242` succeeds, `4000 0000 0000 0002` declines, `4000 0027 6000 3184` succeeds first and fails later.
- The [webhook simulator](https://developer.paddle.com/webhooks/test-webhooks) needs a public URL (tunnel). Sandbox retries only 3 times; no payouts; refunds auto-approve every 10 minutes.
- No no-sign-up route appears in Paddle's developer docs† ([CLI](https://developer.paddle.com/sdks/cli/)).

## 3. Integration shape: Next.js 16 + Postgres

### Checkout and portal
- **Use the hosted pages.** Redirect to Stripe Checkout and the [customer portal](https://docs.stripe.com/customer-management). Less code and the smallest card-data duty.
- Paddle works through [Paddle.js and Paddle-approved checkout pages](https://developer.paddle.com/build/tools/sandbox).
- Portal limits ([source](https://docs.stripe.com/customer-management)): a subscription with several products can only be cancelled there; `past_due` ones cannot be changed; a change during a trial **ends the trial** unless `trial_update_behavior=continue_trial`. So use one product with a per-seat quantity.
- Managed Payments [only creates subscriptions through Checkout or Payment Links](https://docs.stripe.com/payments/managed-payments) and has no custom checkout domain.

### Webhook events
- **Stripe** ([subscription events](https://docs.stripe.com/billing/subscriptions/webhooks)): `checkout.session.completed`, `customer.subscription.created|updated|deleted|paused|resumed|trial_will_end`, `invoice.paid`, `invoice.payment_failed`, `invoice.payment_action_required`, `invoice.finalization_failed`, `charge.refunded`, `charge.dispute.created`, `customer.updated`.
- **Paddle** ([guide](https://developer.paddle.com/build/subscriptions/provision-access-webhooks)): `subscription.created` and `subscription.updated` cover renewals, plan and status changes; add `transaction.completed` if you record payments.

### The handler
1. Route handler reads the **raw body** with [`await request.text()`](https://nextjs.org/docs/app/api-reference/file-conventions/route).
2. Check the signature. [Stripe](https://docs.stripe.com/webhooks): `Stripe-Signature`, HMAC-SHA256 of `t.body`, 5-minute tolerance. [Paddle](https://developer.paddle.com/webhooks/signature-verification): `Paddle-Signature`, HMAC-SHA256 of `ts:body`, SDK tolerance 5 seconds.
3. Insert the event ID into a table with a unique key; a conflict means duplicate.
4. Answer 2xx fast; process from that table. Paddle allows [5 seconds](https://developer.paddle.com/webhooks/respond-to-webhooks).
5. **Do not trust order** ([Stripe](https://docs.stripe.com/webhooks), [Paddle](https://developer.paddle.com/webhooks/respond-to-webhooks)). Treat an event as "something changed": fetch the current subscription from the API and upsert it, one worker per subscription (row lock).

Retries: [Stripe live up to 3 days (sandbox 3 times)](https://docs.stripe.com/webhooks); [Paddle live 60 times over about 2 days](https://developer.paddle.com/webhooks/respond-to-webhooks). Add a daily job that re-reads live subscriptions, to repair anything missed.

### The app's own copy
`billing_customer(org_id, provider, external_id)`, `subscription(org_id, provider, external_id, price_key, status, seats, trial_end, current_period_end, cancel_at, grace_until, synced_at)`, `billing_event(provider, event_id unique, type, received_at, processed_at)`. Access is decided from this table only, never from the checkout return URL.

### Lifecycle rules

| Case | What to do |
|---|---|
| Free trial | `trialing` = full access. Test the [trial-end warning and conversion](https://docs.stripe.com/billing/testing) with a test clock. Disclose the trial terms on the site |
| Failed payment | `past_due` = keep access, show a banner to the portal. Stripe's default is [up to 8 retries in 2 weeks](https://docs.stripe.com/billing/revenue-recovery/smart-retries), then cancel, unpaid, past_due or pause as you set. Revoke on [`canceled` or `unpaid`](https://docs.stripe.com/billing/subscriptions/webhooks) |
| First payment fails | `incomplete`, [23 hours](https://docs.stripe.com/billing/subscriptions/webhooks) to fix; no access |
| Seat change | Update quantity with [proration](https://docs.stripe.com/billing/subscriptions/change-price). **Changing the price resets quantity to 1 unless you send it.** To grant added seats only after payment, use [pending updates](https://docs.stripe.com/billing/subscriptions/pending-updates) |
| Cancel at period end | [`cancel_at_period_end=true`](https://docs.stripe.com/billing/subscriptions/cancel); access stays until `customer.subscription.deleted`. Paddle: [a scheduled change](https://developer.paddle.com/build/subscriptions/provision-access-webhooks), which blocks item updates while pending |
| Downgrade | Apply at period end ([subscription schedule](https://docs.stripe.com/billing/subscriptions/change-price) on Stripe). Decide in the app what happens when members exceed seats |

### PCI (card industry security rules)
- Stripe hosted Checkout, embedded Checkout and Elements all fall under [SAQ A](https://stripe.com/guides/pci-compliance), the shortest self-assessment form; you still [attest every year](https://docs.stripe.com/security/guide). Sending card numbers through your server means SAQ D.
- Pages that **embed** a payment form must also [confirm they are safe from script attacks](https://blog.pcisecuritystandards.org/faq-clarifies-new-saq-a-eligibility-criteria-for-e-commerce-merchants)†; pure redirect pages are outside that added test. One more reason to redirect.
- What an MoR seller must attest is **not confirmed**.

## 4. Banned businesses and freeze risk

An ordinary business SaaS is allowed everywhere. Watch these:

- **Stripe** ([list](https://stripe.com/legal/restricted-businesses)): extra review for file sharing, content platforms, telehealth, dating, crypto, payment aggregation; banned: unlicensed software or media, fake traffic or engagement, shady remote support. In Mexico, SEO services are listed as banned.
- **Paddle** ([list](https://www.paddle.com/help/start/intro-to-paddle/what-am-i-not-allowed-to-sell-on-paddle)): software only. No consulting or human services, marketplaces, marketing automation such as mass SMS, dating, gambling, financial services. Extra review for VPNs and content generation.
- **Polar** ([list](https://polar.sh/docs/merchant-of-record/acceptable-use)): no human services or marketplaces; AI generation tools get closer review.
- **Freezes.** Stripe can [pause money with no fixed end date](https://support.stripe.com/questions/settlement-pauses-faq) during a review. Paddle may [ask for more information before releasing payments](https://www.paddle.com/help/start/intro-to-paddle/which-countries-are-supported-by-paddle). Polar warns about [dispute rates near 0.7%](https://polar.sh/docs/merchant-of-record/fees). Managed Payments may [refund without approval if you do not reply in 48 hours](https://docs.stripe.com/payments/managed-payments/how-it-works.md).
- Lower the risk: sell only what the reviewed site describes, make cancelling easy, use a recognisable statement name, answer support fast, keep a cash buffer, and keep your own export of customers and subscriptions.

**On the site before approval** ([Paddle domain review](https://www.paddle.com/help/start/account-verification/what-is-domain-verification), [Stripe checklist](https://docs.stripe.com/get-started/checklist/website)):
- Live over HTTPS, no password wall.
- Product description and what each plan includes.
- Pricing with the currency named.
- Terms (with the company or sole trader's name), privacy policy, refund policy, linked in the navigation.
- Cancellation policy and trial or promotion terms.
- Contact by email or phone, not only a form (Stripe); business address if there is one.

## 5. Recommendation and adapter

**Go live on Paddle.** It is the only option here that takes a seller in all seven countries, takes worldwide sales tax, invoices and disputes off a small team, and at $50 costs less than Stripe Mexico on a foreign card (6.0% against 7.1% before IVA and tax tooling); the price is a higher fee at $10 and a monthly payout with a $100 minimum. Meanwhile, build the adapter and prove the subscription logic in a Stripe claimable sandbox, which needs no sign-up, and write the Paddle adapter when someone opens a Paddle sandbox. **What would change it:** (a) the country is Mexico and most buyers are Mexican paying in pesos → Stripe is much cheaper, if you accept doing the tax and invoicing; (b) you form a US company → compare Stripe Managed Payments; (c) Stripe adds your country to Managed Payments; (d) Paddle rejects the product or domain → Polar (not for Honduras); (e) monthly prices stay under $10 → get Paddle's quote first.

### Adapter: what it should cover

| Operation | Notes |
|---|---|
| `createCheckout(org, priceKey, seats, trialDays, returnUrls)` | Returns a URL or a client token (Paddle.js needs the second) |
| `createPortalSession(org)` | |
| `getSubscription(externalId)` | Returns the normalised record; the one source of truth for sync |
| `changeSeats`, `changePlan(when: now \| period_end)`, `previewChange` | Proration stays inside the adapter |
| `cancel(when)`, `resume` | |
| `verifyWebhook(rawBody, headers)` | Returns `{eventId, type, occurredAt, subscriptionId}` |
| `listSubscriptions()` | For the daily repair job and for migration |
| `capabilities` | MoR or not, pause, trial rules, custom domain |

- Normalised statuses: `trialing, active, past_due, paused, unpaid, canceled, incomplete`.
- The app uses its own `priceKey` (for example `pro_monthly`); each adapter maps it to provider IDs.
- Grace period and seat limits are app rules, outside the adapter.
- Swapping providers does **not** move saved cards by itself: plan a provider-to-provider migration or ask customers to pay again.

## Open points

1. The founder's country, and whether a company exists.
2. Tax and invoicing at home for MoR payouts (and CFDI in Mexico).
3. Whether the claimable sandbox key supports `listen`, test clocks and the portal (needs one real run).
4. Paddle: fee basis with tax, fee kept on refunds, payout in local currency, company documents, price quote under $10.
5. Verify the † items on their pages.
