# Paid survey plans (Paystack)

Rigelco Surveys takes payment for the Standard, Advantage and Premier plans through
[Paystack](https://paystack.com): cards, MTN MoMo, Vodafone Cash and AirtelTigo Money, in
GHS or USD. Card and mobile money details stay with Paystack. The site stores only the
plan, the subscription's status and dates, and each payment's reference, amount and date
(`db.payments`, `user.billing`).

## How a client pays

1. On **Plans**, a signed-in client clicks **Subscribe to Standard** (or Advantage, Premier).
2. The site asks Paystack for a checkout page for that plan (`POST /api/billing/checkout`)
   and sends the client there.
3. After paying, Paystack sends them back to `/billing/return`. The site checks the payment
   with Paystack itself (`/transaction/verify`), never trusting the address bar, and moves
   the account to the plan.
4. Paystack renews the plan automatically each month or year. Its webhook
   (`POST /paystack/webhook`, signed with the secret key) tells the site about renewals,
   failed payments and cancellations.
5. In **My Account → Your plan → Billing**, the client sees the plan, the renewal date and
   **Update payment details or cancel**, which opens Paystack's own subscription page.
   After cancelling they keep the plan until the paid period ends, then move to Basic.

Basic stays free. Team plans and Enterprise are arranged by an administrator
(Admin → Plans), not sold at checkout.

## Settings (Render → Environment)

| Variable | Value |
|---|---|
| `PAYSTACK_SECRET_KEY` | Paystack → Settings → API Keys & Webhooks. `sk_test_…` while testing, `sk_live_…` when live. Never in the repo or in chat. |
| `PAYSTACK_PLAN_STANDARD` | Plan code (`PLN_…`) of the Standard plan made in Paystack → Products → Plans (monthly). |
| `PAYSTACK_PLAN_ADVANTAGE` | Plan code of Advantage (yearly). |
| `PAYSTACK_PLAN_PREMIER` | Plan code of Premier (yearly). |
| `BILLING` | `off` (default): every plan free, clients choose their own. `test`: only accounts in `ADMIN_EMAILS` go through checkout; everyone else still chooses free. `on`: everyone buys paid plans at checkout. |

The prices charged are the ones set on the Paystack plans; keep them the same as
`PLAN_DEFS` in `server.mjs` and the Plans page.

In Paystack → Settings → API Keys & Webhooks, set the **Webhook URL** to
`https://www.therigelco.com/paystack/webhook` (test and live each have their own).

## Going live, in order

1. Paystack business account verified (company documents, settlement bank account).
2. Create the three plans in Paystack **test** mode; put the test secret key and test plan
   codes in Render with `BILLING=test`.
3. Sign in with an `ADMIN_EMAILS` account, subscribe with a Paystack test card, check the
   plan switches, the Billing card shows the renewal date, and cancelling works.
4. Create the same plans in **live** mode; replace the key and plan codes with the live ones.
5. Tell existing users before charging starts (the Plans page promises this), then set
   `BILLING=on` and switch **plan limits on** in Admin → Plans, so Basic's limits apply.

Refund policy, VAT and the Terms page ("Paid survey plans") should be checked by the
company's accountant and lawyer before going live.

Tests: `tests/payments.test.mjs` (a stand-in for Paystack's API; no network, no money).
