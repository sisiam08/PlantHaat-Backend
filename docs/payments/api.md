# Advance payments API (Part 3)

All routes are under `/api/v1`; responses use `{ success, data }`. All mutations require `Origin`. ADVANCE is available only when `payment.advance.enabled=true` and at least one provider is enabled with a valid number.

## States

`UNPAID -> PENDING_VERIFICATION -> PAID`  
`PENDING_VERIFICATION -> REJECTED -> PENDING_VERIFICATION`  
`UNPAID -> EXPIRED` (expiry job cancels orders and releases stock)  
`PAID -> PARTIALLY_REFUNDED -> REFUNDED` (refund obligations)

Only `UNPAID` expires. `PENDING_VERIFICATION` never expires; it raises an SLA alert after `payment.slaHours`. A late submission is accepted until `expiresAt + payment.lateGraceHours`; verification reinstates a cancelled order when stock is available, otherwise creates a `REFUND_REQUIRED` obligation.

## Checkout

`POST /checkout` with `paymentMethod: "ADVANCE"` and `Idempotency-Key`.
- Server recomputes all amounts.
- Creates one `PaymentIntent` with server-computed `amountDue`, one allocation per `ShopOrder`, and a snapshot of provider numbers, instructions, warning, account note, verification text and expiry.
- Stock is held and the order starts `paymentStatus: PENDING`.
- `PAYMENT_METHOD_NOT_AVAILABLE` if effective advance is off.

## Buyer

### `GET /advance-payments/orders/:orderId`

```json
{
  "id": "intent-id",
  "orderId": "order-id",
  "orderNumber": "PH-...",
  "status": "UNPAID",
  "amountDue": "1970",
  "paidAmount": "0",
  "remainingAmount": "1970",
  "currency": "BDT",
  "expiresAt": "2026-11-16T16:00:00.000Z",
  "paidAt": null,
  "refundedAmount": "0",
  "instructions": {
    "providers": [{ "provider": "BKASH", "number": "01700000000" }],
    "instructions": "Send the exact order total...",
    "warningText": "Keep the receipt...",
    "accountNote": "Personal",
    "verificationText": "Verification usually takes a few hours.",
    "expiryHours": 12,
    "slaHours": 24,
    "lateGraceHours": 48,
    "capturedAt": "2026-11-16T04:00:00.000Z"
  },
  "submissions": []
}
```

### `POST /advance-payments/orders/:orderId/submissions`

```json
{ "provider": "BKASH", "trxId": "9F7K2M1Q", "senderNumber": "01712345678", "proofUrl": "/uploads/payments/x.webp" }
```

**Proof upload (buyer):** `POST /uploads/images` (multipart `file`, `purpose=payment`) returns `{ key, url }` (envelope). Max 5 MB; JPEG/PNG/WebP/HEIC/HEIF only; the server re-encodes to WebP and strips EXIF. The returned key looks like `payments/<buyerId>/<uuid>.webp`.

`proofUrl` may be:
- that storage key, or
- a URL whose path ends with that exact key (e.g. the `url` returned by the upload).

The server checks the key prefix against the authenticated buyer, then requires an `UploadedAsset` row with the same `publicId`, `ownerId` and `purpose="payment"`, and stores the canonical stored URL. External hosts, `data:`/`javascript:`/other schemes, path traversal and another buyer's upload are rejected with `400 PAYMENT_PROOF_INVALID`.

`201` on first submit, `200`-shape idempotent response for the same pending TrxID, `409 PAYMENT_SUBMISSION_DUPLICATE` for a rejected/other-intent TrxID, `400` for invalid TrxID/mobile/proof or closed window, `429` after too many submissions.

## Admin (`ADMIN` role)

- `GET /admin/advance-payments?filter=pending|sla` — intents + submissions + `underSla`.
- `POST /admin/advance-payments/:id/verify` — `{ "amountReceived": 1970 }`.
  - exact/total -> `{ status: "PAID", remainingAmount: "0", overpaidAmount: "0" }`
  - underpaid -> `{ status: "UNDERPAID", remainingAmount: "60" }` and the intent returns to `REJECTED`
  - overpaid -> `PAID` + `REFUND_PAYABLE` for the excess
  - late cancelled order -> `PAID` with `reinstated: true`, or `PAID_REFUND_REQUIRED`
- `POST /admin/advance-payments/:id/reject` — `{ "reason": "TrxID not found" }`
- `GET /admin/advance-refunds` — obligations (`REFUND_REQUIRED` / `REFUND_PAYABLE`)
- `POST /admin/advance-refunds/:id/complete` — `{ "refundTrxId": "BKASHREF1234" }`; intent becomes `PARTIALLY_REFUNDED` or `REFUNDED`.

## Seller (`SELLER` role)

`GET /seller/orders/:shopOrderId/advance-payment` — read-only `{ status, amountDue, paidAt, refundedAmount }`. Seller transitions to `CONFIRMED/PACKED/SHIPPED` return `PAYMENT_REQUIRED` until the intent is `PAID` or `PARTIALLY_REFUNDED`.

## Error codes

`PAYMENT_NOT_FOUND`, `PAYMENT_REQUIRED`, `PAYMENT_EXPIRED`, `PAYMENT_ALREADY_PAID`, `PAYMENT_INVALID_STATE`, `PAYMENT_SUBMISSION_DUPLICATE`, `PAYMENT_AMOUNT_MISMATCH`, `PAYMENT_PROOF_INVALID`, `PAYMENT_METHOD_NOT_AVAILABLE`, `TOO_MANY_REQUESTS`, `FORBIDDEN`/`NOT_FOUND` for permissions.

## Jobs

`PaymentsScheduler` runs on startup and every 5 minutes: `expireUnpaid()` and `alertSla()`. Both are idempotent, use stored timestamps, row locks and a process-level overlap guard.

---

# Part 4 settlement API (2026-11-18)

All routes are under `/api/v1` and use the standard `{ success, data }` envelope. Mutations require
an `Origin` header. Money values are decimal strings in BDT (`"960.00"`), never floats. Seller/admin
roles are enforced server-side; a buyer cannot read another buyer's order or dispute.

## Seller wallet

### `GET /seller/wallet`

```json
{
  "balances": {
    "available": "960.00",
    "pending": "0.00",
    "onHold": "0.00",
    "withdrawalReserved": "600.00",
    "totalWithdrawn": "600.00",
    "codDues": "100.00",
    "net": "960.00"
  },
  "pendingOrders": [
    { "shopOrderId": "so_1", "amount": "960.00", "releaseAt": "2026-11-20T10:00:00.000Z" }
  ],
  "payoutProfile": {
    "method": "BKASH",
    "accountMasked": "017*****78",
    "accountName": "Rahim Uddin",
    "updatedAt": "2026-11-18T10:00:00.000Z",
    "cooldownUntil": "2026-11-19T10:00:00.000Z"
  },
  "settings": {
    "minimumAmount": 500,
    "methods": ["BKASH", "NAGAD", "BANK"],
    "maxPendingRequests": 3,
    "codDuesLimit": 1000,
    "processingText": "Payouts are processed within 2 business days."
  }
}
```

`payoutProfile` is `null` until the seller saves one. `pendingOrders` is the per-order countdown feed;
`releaseAt` is snapshotted and never changes when the setting changes later.

### `GET /seller/wallet/transactions?page=1&limit=20&type=SELLER_RELEASE`

Paginated raw ledger rows (`data`, `meta`). Use `account` + `type` for the seller-facing labels;
legacy rows have `account: null`.

### `GET /seller/wallet/payout-profile`

`200` with `{ method, accountMasked, accountName, updatedAt }` or `null`.

### `PUT /seller/wallet/payout-profile`

```json
{ "method": "BKASH", "accountNumber": "01712345678", "accountName": "Rahim Uddin" }
```

`200` on success. bKash/Nagad require a valid BD mobile; bank requires
6-34 digits. Invalid input returns `422` with field errors `accountNumber`/`accountName`. The account is
encrypted at rest and only the mask is returned. A change inside `payout.cooldownHours` returns
`422 PAYOUT_PROFILE_COOLDOWN` and sends a notification. A method outside `payout.methods` returns
`422 PAYOUT_METHOD_NOT_ALLOWED`.

### `GET /seller/wallet/withdrawals?status=PENDING&page=1&limit=20`

Paginated seller requests, newest first. Row shape:

```json
{
  "id": "payout_1",
  "payoutNumber": "PO-000123",
  "amount": "600.00",
  "status": "PENDING",
  "method": "BKASH",
  "accountMasked": "017*****78",
  "reference": null,
  "rejectionReason": null,
  "balanceSnapshot": "960.00",
  "dueBy": "2026-11-20T10:00:00.000Z",
  "overdue": false,
  "paidLate": false,
  "createdAt": "2026-11-18T10:00:00.000Z",
  "processedAt": null
}
```

### `POST /seller/wallet/withdrawals`

Header `Idempotency-Key` is strongly recommended (same key returns the existing request).

```json
{ "amount": 600, "method": "BKASH" }
```

`201` with the withdrawal row. Errors:
`422 PAYOUT_BELOW_MINIMUM`, `422 PAYOUT_EXCEEDS_AVAILABLE`, `422 PAYOUT_TOO_MANY_PENDING`,
`422 PAYOUT_COD_DUES_BLOCKED`, `422 PAYOUT_PROFILE_REQUIRED`, `422 PAYOUT_METHOD_NOT_ALLOWED`,
`422 PAYOUT_DESTINATION_INVALID`. The last one blocks withdrawal when a legacy stored destination is
still invalid; the seller fixes it on `/seller/payout-accounts` (list responses expose `needsUpdate`).
The amount is reserved immediately (`SELLER_AVAILABLE -> SELLER_WITHDRAWAL_RESERVED`), so parallel
requests can never overdraw.

## Buyer: delivery confirmation and disputes

### `POST /orders/shop-orders/:id/confirm-receipt`

Buyer-only, delivered order, no open dispute, `return.earlyRelease=true`. Sets `releaseAt = now` and
runs the release job immediately. `200 { "released": true }`; `400` if not delivered / early release
disabled; `409 COMPLAINT_NOT_ALLOWED` if a dispute is open.

### `POST /complaints` (existing endpoint, Part 4 rules)

```json
{
  "shopOrderId": "so_1",
  "type": "DAMAGED_PLANT",
  "description": "The leaves were broken on arrival",
  "attachments": ["/uploads/disputes/evidence.webp"]
}
```

Part 4 adds: buyer-only delivered order, inside `return.windowHours`, one open dispute per ShopOrder
(`409 COMPLAINT_NOT_ALLOWED`), photo required when `return.photoRequired`, at most
`return.maxEvidencePhotos` photos, and `sellerResponseDueAt = now + return.disputeSellerHours`.
Creating a dispute moves the seller funds to `SELLER_ON_HOLD` and notifies the seller/admins.
Types map to the existing enum (`DAMAGED_PLANT`, `WRONG_ITEM`, `NOT_AS_DESCRIBED`, `NOT_DELIVERED`,
`LATE_DELIVERY`, `OTHER`). Attachment uploads use `POST /uploads/images`.

### `POST /complaints/:id/comments` and seller comments

Unchanged. A seller comment sets `SELLER_RESPONDED` and `sellerRespondedAt`; after
`sellerResponseDueAt` or after a decision it returns `400 COMPLAINT_NOT_ALLOWED`.

## Admin: disputes

### `GET /admin/complaints?status=OPEN`

Existing queue; each complaint now includes `decision`, `sellerResponseDueAt`, `sellerRespondedAt`,
`fundsHeldAt`, `decidedAt`, `refundAmount`, attachments and comments.

### `POST /admin/complaints/:id/decision`

```json
{
  "decision": "REFUND_PARTIAL",
  "reason": "Two of five plants were damaged",
  "refundAmount": 300,
  "refundTrxId": "BKASHREF1234"
}
```

- `REJECTED` / `RETURN_TO_SELLER`: releases `SELLER_ON_HOLD` back to `SELLER_PENDING` (future
  release) or `SELLER_AVAILABLE` (window already passed). Complaints become `REJECTED` / `CLOSED`.
- `REFUND_FULL`: refund amount = ShopOrder total; `REFUND_FULL` decision.
- `REFUND_PARTIAL`: `refundAmount` is required and must be = ShopOrder total.
- With `refundTrxId`: creates a `PROCESSED` refund, posts `REFUND_PAYABLE -> REFUNDS_PAID`, returns
  `200` with the complaint. Without it: creates a `REQUESTED` refund and keeps `REFUND_PAYABLE`; the
  existing `POST /admin/refunds/:id/process` completes it later.
- Idempotent: repeating the same decision returns the stored result; a different decision on a
  decided dispute is rejected (`409 COMPLAINT_NOT_ALLOWED`). Every decision is audited with the
  reason. A COD order has no held platform funds; the legacy refund/commission reversal path applies.

Error codes: `400 VALIDATION_FAILED`, `404 NOT_FOUND`, `409 COMPLAINT_NOT_ALLOWED`.

## Admin: withdrawals and payouts

### `GET /admin/withdrawals?status=PENDING&due=soonest|overdue`

Payout queue: the withdrawal row plus `seller { id, businessName, name }` and
`balanceSnapshot`. Only seller-initiated rows (`requestedById != null`) are returned.
`due=overdue` returns open requests past `dueBy`; `due=soonest` orders open requests by `dueBy`.
Rows carry `dueBy`, `overdue` and `paidLate`.

### `POST /admin/withdrawals/:id/pay`

```json
{ "reference": "BKASH-889912" }
```

`200`; `PENDING/PROCESSING -> PAID`, posts reserved `-> SELLER_PAID_OUT`, notifies the seller.
Idempotent for an already-paid row. `409 WITHDRAWAL_INVALID_STATUS` for rejected rows.

### `POST /admin/withdrawals/:id/reject`

```json
{ "reason": "Account number does not match the holder name" }
```

`200`; `PENDING/PROCESSING -> REJECTED`, returns the reserve to `SELLER_AVAILABLE`, notifies the
seller. Replays return the stored row.

### COD dues

`POST /admin/sellers/:id/dues-payments` now records `COD_DUES` in the account ledger. Body:
`{ "amount": 100, "method": "BKASH", "reference": "TRX123", "note": "..." }`. `200 { balance }`.
Dues appear in the wallet (`balances.codDues`). Withdrawals are blocked while dues exceed
`wallet.codDuesLimit`; when `wallet.codCommissionDeduct=true`, dues are also deducted automatically
from `SELLER_AVAILABLE` as they accrue and on release.

## Admin: ledger and reconciliation

### `GET /admin/reconciliation?from=...&to=...`

Existing order/shop/refund checks plus the A5 settlement block:

```json
{
  "checked": 42,
  "violations": [],
  "settlement": {
    "receipts": "786.67",
    "buckets": "786.67",
    "difference": "0.00",
    "balanced": true,
    "codDues": "100.00"
  }
}
```

A breach adds `SETTLEMENT_CONSERVATION_BREACH` to `violations`; the admin UI should alert on any
violation. `GET /admin/sellers/:id/balance` returns pending/available plus the Part 4 buckets
(`onHold`, `withdrawalReserved`, `totalWithdrawn`, `codDues`).

## Jobs

`SettlementScheduler` runs on bootstrap and every 5 minutes: releases due `SELLER_PENDING` rows for
delivered advance orders with `releaseAt <= now`, no open dispute and `fundsReleasedAt = null`,
locking each ShopOrder row. Catch-up safe; idempotent; notifies the seller.

## UI brief (next session)

Build these screens against the contract above. Reuse existing design tokens/components; no new
token system.

1. **Seller Wallet** (`/seller/earnings` or a new `/seller/wallet`): four summary cards (Available,
   Pending with per-order countdown, On hold, Total withdrawn) + COD dues row; a plain-language
   window explanation; transactions table with account/type filter; loading/empty/error states.
2. **Withdrawal dialog**: amount (min from wallet settings), method select from `settings.methods`,
   destination mask, available/dues context, inline errors for min/exceeds/pending/dues; success
   toast and the request appears in the list.
3. **Payout profile**: method + number + holder name, masked display, cooldown notice, save +
   notification; never show the full number back.
4. **Buyer report-a-problem flow**: from a delivered order show `releaseAt` / "report until" and an
   "Everything is fine" early-release action; dispute form with type, description, photo upload;
   dispute timeline with status, seller response, decision and refund reference.
5. **Admin disputes queue**: open/under-review list, evidence viewer, seller-response deadline,
   decision dialog (reject/refund full/partial/return) with required reason and optional refund
   TrxID; refund amount validation against the order total.
6. **Admin payout queue**: pending requests with seller, amount, method + masked destination, balance
   snapshot, pay dialog (reference) and reject dialog (reason).
7. **Admin ledger/reconciliation**: settlement summary (receipts, buckets, difference, COD dues),
   violation list with alert; per-seller balance/ledger drill-down.

### `POST /admin/withdrawals/:id/destination`

Returns the full payout destination for **one** withdrawal request. Admin-only; never included in
list responses.

1. `POST /admin/settings/reauth` with `{ "keys": ["withdrawal.destination:<id>"], "password": "..." }`.
2. `POST /admin/withdrawals/:id/destination` with header `x-settings-reauth: <token>`.

```json
{
  "method": "BKASH",
  "accountName": "Rahim Uddin",
  "accountNumber": "01712345678",
  "accountMasked": "017*****78"
}
```

The token is short-lived and single-use (a second reveal returns `400 VALIDATION_FAILED`). The route
is limited to 5 requests/minute, returns `Cache-Control: no-store`, and writes the audit entry
`withdrawal.destination_revealed` with admin/withdrawal/time/IP but **never** the account number.
`404 NOT_FOUND` for a non-seller/manual payout, `422 WITHDRAWAL_DESTINATION_UNAVAILABLE` when the
seller has no matching payout account. UI: masked list value + �Show payout details� ? password
re-auth ? copy ? auto-hide after 60 seconds or navigation; the value is not put in a query cache.



## Courier settlement and COD dues (Prompt 3 Parts A/B/E)

### `POST /admin/courier/issues/:id/resolve-partial`

```json
{ "outcome": "DELIVERED", "note": "Rider delivered one of two bags" }
```

Admin-only; requires the single-use `x-settings-reauth` token for scope `courier.partial:<issueId>`. Only an OPEN `PARTIAL_DELIVERY` issue with a ShopOrder can be resolved. The order moves
through SHIPPED if needed, then to DELIVERED (courier source, proof skipped) or FAILED_DELIVERY. The
issue is marked RESOLVED with the note. A second call returns `400`; COD dues stay idempotent through
`cod_dues:<shopOrderId>`.

### `POST /admin/shops/:id/dues-grace` and `DELETE /admin/shops/:id/dues-grace`

```json
{ "days": 2, "reason": "Payment confirmed by bank" }
```

Keeps a shop visible above the COD dues limit for 1-30 days and records an audit entry. Deleting the
grace re-evaluates visibility immediately. Neither endpoint changes the dues balance. When
`dues.hideProductsAtLimit` is on, a shop at/over `wallet.codDuesLimit` is hidden from product,
shop, category, search, wishlist, cart and checkout paths. The buyer sees the existing
`SHOP_UNAVAILABLE` problem only; the reason is internal.

### Withdrawal deadline

New seller requests store `dueBy = requestedAt + withdrawal.payWithinHours`. Seller and admin rows expose
`dueBy`, `overdue` and `paidLate`; paying after `dueBy` sets `paidLate=true`. An hourly job sends
one due-soon reminder and one overdue notice, and does not change the payout state.



## Steadfast payout reconciliation and delivery variance (Prompt 3 C/D)

### `POST /admin/courier/payouts/sync`

Queues one `PAYOUT_SYNC` durable job per ACTIVE connection. The job reads at most 5 pages and 20
payment details, stops at the first already-known **complete** payout (`syncComplete=true`), skips non-ACTIVE connections and marks a
401 connection INVALID. It never calls the real API from automation.

### `GET /admin/courier/payouts?connectionId=&match=matched|unmatched&page=&limit=`

Returns payout headers with raw times and raw JSON plus their lines. A line is MATCHED only when the
invoice belongs to the same shop as the connection; foreign or unknown invoices stay UNMATCHED and
open a `PAYOUT_LINE_UNMATCHED` issue. Matching can fill `courierDeliveryCharge` when the webhook did
not, sets `courierPayoutCharge`, and opens `COD_AMOUNT_MISMATCH`, `PAID_NOT_DELIVERED` and
`DELIVERED_NOT_PAID` issues. No payout path posts to the seller ledger.

### `GET /admin/courier/variance?from=&to=&shopId=&lane=&origin=&destination=&quoteSource=&page=&limit=`

Returns `{ rows, summary }`. Rows compare the Prompt 1 quote snapshot with the real courier charge
for DELIVERED orders only. Summary has `count`, `shareAboveQuote`, `averageByLane` and
`worstRoutes`. Rows include the Steadfast origin/destination ids for the prefilled override link.
No balance is changed.

The daily variance job alerts admins once per lane per week when at least 10 delivered orders in
30 days average above `delivery.variance.alertAboveBdt`.

Incomplete payout rows (header written, lines not finished) are reprocessed. Line upserts and issue dedupe make the retry safe; `syncComplete` is flipped only after every line and match effect succeeds.

## Delivery quote cache durability

### `GET /admin/delivery-rates/cache/export`

Admin-only JSON export of the current quote cache (same `source`/date filters as the cache table):
`{ "csv": "..." }`. Columns:
`from,to,weightStep,charge,lane,base,weight_extra,source,fetchedAt`; the admin UI downloads the
string as `courier-cache.csv`.

### `POST /admin/delivery-rates/cache/pin`

```json
{ "ids": ["..."] }
```

Pins cache rows as permanent admin overrides. `ids` is optional; omitted means all priced cache rows.
Already-overridden rows are skipped; `{ "count": n }` is the number of new overrides. This is not a
sync and never calls Steadfast. The cache table also has a per-row Pin action.

### `POST /admin/delivery-rates/cache/refresh`

Queues one durable `DELIVERY_QUOTE_REFRESH` job for cache rows older than
`delivery.quote.cacheFreshHours`. Returns `{ queued, liveEnabled, jobId? }`. If live is disabled it
returns `queued:false` and writes no job. The scheduler processes up to 200 stale rows per tick
(oldest first) and respects the 1 req/s limit, timeout and circuit breaker. Rate-limit/5xx failures
are counted per row and do not abort the batch.

### `GET /admin/delivery-rates/cache/refresh/:id`

Returns the durable job status: `PENDING|RUNNING|DONE|FAILED`, `total`, `fetched`, `failed`,
`skipped`, `error` and timestamps.

Cache age summary on `GET /admin/delivery-rates/cache` is `fresh|stale|expired|pinnable`; expired
rows cannot price a checkout and remain visible for manual review. The refresh job is additively
stored in `DeliveryQuoteRefreshJob` (migration `20261127170000_delivery_quote_refresh_job`).


## Customer tracking and manual courier fields (Prompt 4 A/B)

### `GET /orders/:orderId/shop-orders/:shopOrderId/tracking?page=&limit=`

Customer owner only; any other customer gets `404 ORDER_NOT_FOUND`. Throttled to 10 requests/minute
per user. Returns:

```json
{
  "shopOrderId": "...",
  "shopOrderNumber": "PH-...",
  "status": "SHIPPED",
  "placedAt": "...",
  "history": [{ "id": "...", "status": "PACKED", "at": "..." }],
  "expectedDeliveryFrom": "...",
  "expectedDeliveryTo": "...",
  "courier": {
    "connected": true,
    "provider": "STEADFAST",
    "name": "Steadfast",
    "trackingCode": "...",
    "trackingUrl": "https://...",
    "status": "delivered",
    "statusAt": "...",
    "bookedAt": "..."
  },
  "events": [{ "id": "...", "text": "Parcel received at hub.", "at": "..." }],
  "latestEventAt": "...",
  "canRefresh": false,
  "nextRefreshAt": "...",
  "refreshedAt": "...",
  "stale": false,
  "staleReason": null,
  "meta": { "page": 1, "limit": 20, "total": 3, "totalPages": 1 }
}
```

Events are newest first; `source`, notes, actors, rider phone, credentials, webhook data, raw
payloads and issues are never exposed. Text is tag/control-character stripped and capped at 500
characters. For a connected BOOKED non-terminal parcel a request may refresh status through the
same mapper/storage as Prompt 2; the shared per-parcel floor is 60 seconds. A failed refresh returns
stored data with `stale`/`staleReason` instead of failing.

### `PATCH /seller/orders/:id/manual-courier`

```json
{
  "courierName": "Pathao",
  "trackingCode": "PATH-123",
  "trackingUrl": "https://pathao.example/t/PATH-123",
  "expectedDeliveryDate": "2026-11-30T12:00:00+06:00"
}
```

Seller-owned, SHIPPED only, unbooked parcels only. All fields optional but at least one is required.
Names/codes are capped at 100 printable characters; URL must be HTTPS with no credentials, max 500;
date cannot be before today in Asia/Dhaka. Connected BOOKED parcels return `400 VALIDATION_FAILED`.
The update writes one SHIPPED->SHIPPED history row and one
`order.manual_courier_updated` audit row. The same optional fields are accepted on the transition to
SHIPPED.

## Earnings report, stats and fallback (Prompt 4 C/D/E)

### `GET /seller/earnings-report?from=YYYY-MM-DD&to=YYYY-MM-DD`

Seller-scoped, read-only. Defaults to the last 30 Asia/Dhaka days. Returns delivered shop-order rows
with `grossProductSales`, `deliveryCollected`, `platformFee`, `courierCharge`, `codFee`,
`netAfterCourier`, `walletNet`, `freeDelivery`, `matched`/`courierSource`, plus a summary, a daily
net series and the legend. `courierCharge` uses the matched payout charge or the webhook-reported
charge; otherwise 0 is marked as an estimate. Summary totals equal the row sums. No customer PII or
other seller data is returned.

### `GET /seller/earnings-report/export?from=&to=`

Same range, `text/csv` attachment. Amounts are unformatted decimal strings; fields with commas,
quotes or newlines are escaped.

### `GET /seller/courier/stats`

Returns `{ available, stale, fetchedAt, stats }`. The first request may return `available:false`
while a background `/stats` refresh runs. Cached for 10 minutes; failures are honest “not available”
and never block the page. Only counts/rates are stored.

Admin `GET /admin/courier/connections` includes the cached stats for ACTIVE connections.

### Lost-connection fallback

A seller may transition a BOOKED, non-terminal parcel to DELIVERED or FAILED_DELIVERY only when the
Steadfast connection is not ACTIVE and has been inactive for `courier.lostFallbackHours` (1-168,
default 24). ACTIVE connections return `400 COURIER_VALIDATION` for seller completion. A completed
fallback sets `deliveredAtSource=SELLER_FALLBACK` for DELIVERED, opens `COURIER_FALLBACK_USED`, and
uses the normal manual proof/settlement/dispute path. A later terminal courier signal that contradicts
the seller's terminal status opens `COURIER_CONFLICT`; it never reverses the order automatically.

## Refund cases and working-day calendar (Part 1, 2026-11-29)

Admin only. All responses are wrapped by the standard API envelope. Existing `/admin/refunds` and
`/admin/payments/refunds` endpoints remain for unadopted rows; for an adopted case their
approve/reject/process/complete actions return `409 REFUND_CASE_MANAGED`.

### `GET /admin/refund-cases?tab=call|overdue|awaiting_payment|paid|rejected&q=&page=&limit=`

Lazily adopts existing `Refund` and `RefundObligation` rows on the admin read, then returns a
paginated case list. Customer reads never trigger global adoption; the hourly scheduler owns it.
The customer phone is masked in the list. Each row includes source/status/cause/stage, `callDueBy`,
`payDueBy`, `callAttempts`, the amount breakdown and the shop/order summary.

### `GET /admin/refund-cases/:id`

Returns the case, call log, order/payment summary, courier tracking events, padded customer phone and
`policyProposals` for `CUSTOMER`, `SELLER` and `COURIER` so the workbench can show the engine result
live before confirmation. The case includes `pickedUpAt`, `pickedUpSource` (`COURIER_VERIFIED`,
`SELLER_DECLARED` or `null` on historical rows), the policy explanation text and any open
`REFUND_CALL_OVERDUE`/`REFUND_PAYMENT_OVERDUE` issues.

### `POST /admin/refund-cases/:id/calls`

Body `{ outcome: "CONFIRMED"|"NO_ANSWER"|"WRONG_NUMBER"|"NOT_REACHED"|"REJECTED", note? }`. Appends an
attempt, increments `callAttempts` and keeps the case pending. `REJECTED` needs a note.

### `POST /admin/refund-cases/:id/confirm`

Body `{ cause: "CUSTOMER"|"SELLER"|"COURIER", note?, amountOverride?, reauthToken? }`. Requires at
least one call attempt whose outcome is `CONFIRMED`. Computes the policy snapshot, sets `confirmedAt`/`payDueBy`, and moves the case
through `CONFIRMED` to `PAYABLE`. An override must be positive, no greater than the proposal, carry a
note and a scoped `refund.override:<caseId>` re-auth token. A confirmation that creates a seller due
requires a note; it becomes the seller-visible ledger reason at payment.

### `POST /admin/refund-cases/:id/pay`

Body `{ trxId?, note?, reauthToken?, trxIdOverride? }`. A positive refund requires a TrxID and a
scoped `refund.pay:<caseId>` re-auth token; a zero-value case may close without either. A TrxID
already attached to another refund is a `409`; `trxIdOverride: true` plus a note stores a
case-scoped override key. A concurrent unique-key race returns the same conflict. The transaction
locks the case, posts the deterministic `refund_case:<id>:paid` ledger batch, completes the source
`Refund`/`RefundObligation` and `PaymentIntent`, and moves the case `PAYABLE -> PAID` once. Repeating
a paid request returns the case; a concurrent loser gets `409 REFUND_INVALID_STATUS` and posts
nothing. COD customer refunds use `COD_REFUNDS_PAID`; advance refunds debit `PLATFORM_HOLDINGS`.

### `POST /admin/refund-cases/:id/reject`

Body `{ reason }`. Moves an active case to `REJECTED`, stores the customer-visible reason and audits
the change.

### `POST /admin/refund-cases/:id/cancel`

Body `{ reason }`. Cancels only a `REQUESTED`/`CALL_PENDING` case, stores `cancelledAt`,
`cancelledBy` and `cancelReason`, resolves open deadline issues and audits the change. The customer
response exposes `cancellationReason`.

### `GET /admin/calendar/settings`

Returns `{ weeklyOffDays: number[], holidays: AdminHoliday[] }`. Holiday dates are Asia/Dhaka date
keys; the scheduler reads the same settings.

### `POST|PATCH|DELETE /admin/calendar/holidays[/:id]`

Add, edit or delete a government holiday. A duplicate date returns `409 CONFLICT`; names are
trimmed and must be 1-50 characters; deleting a date only affects future deadline calculations.

### `POST /admin/calendar/holidays/import/preview` and `/import`

Body `{ csv }` with `date,name,note` rows (maximum 200 KB / 1,000 rows). The parser accepts quoted
commas and escaped quotes. Preview returns `{ rows, errors }` with create/update/unchanged,
existing values and field-level changes, and never writes; import writes all valid rows in one
transaction only when the preview has no errors.

## Customer refund cases (Part 2, 2026-11-30)

Customer only; ownership is checked on every read/write.

### `GET /refunds/cases?orderId=&shopOrderId=&page=&limit=`

Returns the customer's sanitized cases. Amounts remain `null` and `amountConfirmed=false` until a
cause is confirmed. The response has no seller due, fee or internal cause fields.

### `POST /refunds/cases`

Body `{ shopOrderId, reasonCode: DAMAGED|WRONG_ITEM|NOT_AS_DESCRIBED|NOT_RECEIVED|CHANGED_MIND|OTHER, reasonText }`
and a required `Idempotency-Key` header. Allowed for an advance order that is
`CANCELLED`/`FAILED_DELIVERY`, or a delivered order within `return.windowHours`. The shop-order
advisory lock and partial unique active-case index ensure one active case; a duplicate request or
repeated key returns the same case id and body. Terminal cases do not block a later case.

### `GET /refunds/cases/:id`

Returns the same sanitized shape for one owned case, including the final product/delivery breakdown
after confirmation and the rejection reason if rejected. The customer shape contains only status,
the customer's own reason, dates, deadlines, customer refund/breakdown and `explanationKey`; it
never contains internal reason codes, seller due, fee reversal, return loss, claim data or admin
notes.

## Courier claims (Part 2, 2026-11-30)

Admin only except the seller read-only list.

### `GET /admin/courier/claims?status=&type=&q=&page=&limit=`

Queue of claims with order/shop/tracking summary. `GET /admin/courier/claims/:id` returns one claim.

### `POST /admin/courier/claims`

Body `{ shopOrderId, type: LOST|DAMAGED|OTHER, claimedAmount, adminNote?, sellerNote? }`. Opens a
manual claim. A COURIER-caused, claim-eligible refund case creates one automatically; the unique
`refundCaseId` prevents duplicates.

### `PATCH /admin/courier/claims/:id`

Body may include `type`, `status`, `claimedAmount`, `recoveredAmount`, `adminNote`, `sellerNote`.
Status moves `OPEN -> SUBMITTED -> SETTLED|REJECTED` only. Recovered compensation is informational and
posts no ledger entry.

### `GET /admin/courier/claims/:id/packet`

Returns the printable packet: order summary, invoice, consignment, tracking code/link, booking and
pickup times, verified tracking history, COD/declared amount, items, delivery/complaint photos and
ready-to-copy English email text. No secret values are included.

### `GET /seller/courier/claims`

Read-only seller view: claim type/status, claimed/recovered amount, seller note and order numbers.
Internal admin notes are not returned.

## Cancellation approval pending (Part 2, 2026-11-30)

A verified poll with `cancelled_approval_pending`, or a `cancel_request` webhook hint, notifies the
seller once and stores `courierCancelApprovalPendingAt`; the order state never changes. After
`courier.cancelApprovalPendingHours` (default 48, range 6-168), one
`COURIER_CANCEL_APPROVAL_PENDING` admin issue is opened.
