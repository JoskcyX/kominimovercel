# Payments (Paystack)

Kominimo takes payment through **Paystack** for two things:

| What | How it works |
| --- | --- |
| **Pro subscription** (₦2,500 / month) | A Paystack *Plan*. The first payment creates a subscription; Paystack then charges the card every month and tells us by webhook. |
| **Paid courses** | A one-off payment. The price is read from the database, never from the browser. |

Card details never touch Kominimo — buyers pay on Paystack's own page.

## How a payment flows

1. Buyer clicks **Pay** → the server records a *pending* payment and asks Paystack for a checkout link → the browser opens it.
2. Buyer pays on Paystack and is sent back to `/payment/complete`.
3. **Two things happen, and either one is enough:** the return page asks Paystack "did this really succeed?", *and* Paystack calls our webhook. Both go through the same idempotent database function, so whichever lands second does nothing.
4. The database checks the **amount and currency** match what we expected, then grants Pro / enrolment.

Nothing is ever granted because a browser or a webhook *said* it was paid — we always re-check with Paystack, and the database refuses to grant access outside that path.

## One-time setup

### 1. Create the Pro plan
Paystack Dashboard → **Products → Plans → Create plan**
- Name: `Kominimo Pro` · Amount: `2500` NGN · Interval: `Monthly`
- Copy the plan code (looks like `PLN_xxxxxxxxxx`).

The amount here must equal `PRO_TIER.priceCents` in `src/config/plans.ts` (₦2,500 = 250000 kobo). If you change the price, change both.

### 2. Environment variables (Vercel → Settings → Environment Variables)

| Variable | Value |
| --- | --- |
| `PAYSTACK_SECRET_KEY` | `sk_test_…` first, `sk_live_…` when going live |
| `PAYSTACK_PRO_PLAN_CODE` | the `PLN_…` code from step 1 |
| `PAYSTACK_WEBHOOK_SECRET` | optional `whsec_…` (step 3) |
| `APP_URL` | your public site, e.g. `https://kominimo.com` (no trailing slash) |

Test and live use **different** keys, plan codes and webhook settings — set them per environment.

### 3. Webhook
Dashboard → **Developers → API configuration**
- Webhook URL: `https://YOUR-DOMAIN/api/public/paystack-webhook` (set it for **both** Test and Live)
- Recommended: generate a **Webhook signing secret** and put it in `PAYSTACK_WEBHOOK_SECRET`. Without it we verify Paystack's older `X-Paystack-Signature` header, which is still safe but has no timestamp.

> ⚠ Don't delete or rotate your secret key before confirming webhooks carry `Paystack-Signature` — Paystack stops sending the old header when the key is removed.

### 4. Apply the database migration
`npm run db:migrate` (adds `0008_payments.sql`).

### 5. Check
`npm run check:env` reports whether Paystack is configured and whether you're on a TEST or LIVE key.

## Test it before taking real money
1. Use your **test** key and test webhook URL.
2. Upgrade a throwaway tutor account with Paystack's test card (Dashboard → *Developers → Test cards*).
3. Confirm: you land on "You're on Pro", the Upgrade page shows the payment, and **Cancel subscription** works.
4. Buy a paid course from a second account; confirm the lessons unlock.
5. In Paystack → **Developers → Webhooks → Logs** confirm deliveries show `200`.
6. **Confirm cancel behaviour once** (see "Known limits" below): after cancelling, check whether Paystack sends `subscription.not_renew` immediately and `subscription.disable` only at period end.

## Going live checklist
- [ ] Paystack business account activated (live keys available)
- [ ] Live key, live plan code and live webhook URL set in Vercel (Production only)
- [ ] `APP_URL` is your real `https://` domain
- [ ] Terms of Use and Privacy Policy name **Paystack** as the payment processor, and describe auto-renewal and cancellation (needs your legal review — not changed automatically)
- [ ] You know where to look when a payment says "needs review": the server log line `[payments] NEEDS REVIEW`

## When something looks wrong
| Symptom | Meaning |
| --- | --- |
| Buyer paid, page says "We need to look at this payment" | The amount/currency Paystack received didn't match what we expected (or the buyer/course was deleted). Nothing was granted. Check the payment in Paystack and refund or fix by hand. Logged as `NEEDS REVIEW`. |
| Buyer paid by bank transfer, page says "Waiting for your bank…" | Normal. Access unlocks automatically when the transfer clears (webhook). |
| Webhook returns 401 | Wrong/rotated secret, or a body was modified in transit. |
| Webhook returns 500 | Our database or Paystack's API was briefly unavailable; Paystack retries automatically. |

## Known limits of this first version
- **Tutors are not paid out for course sales yet.** Course payments land in *your* Paystack balance. Each sale is recorded (`payments.tutor_id`, plus a `course_sale` event), so a payout ledger or Paystack *subaccounts* can be added next — but you need to decide the revenue split first.
- **Referral earnings are recorded, not paid out.** They accrue as `pending` in `referral_earnings`; there is no payout step yet.
- **Currencies:** courses can be sold in NGN or USD. USD only works if your Paystack account has USD enabled. GBP/EUR courses can't be bought yet.
- **Refunds/chargebacks** are handled manually in Paystack; a refund does not automatically remove access.
- **Downgrade timing:** a subscription cancelled by the tutor stays Pro until Paystack sends `subscription.disable`. This is based on Paystack's documented events; verify it in test mode (checklist step 6).
