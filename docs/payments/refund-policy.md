# Refund and return policy

This is the canonical customer, seller and admin policy for refunds. It implements the owner's rules
without inventing legal text. The admin workbench is the only place where money moves.

## Process

1. A customer requests a refund with a reason, or the system opens a case for a cancellation, a
   courier failure or a complaint decision.
2. Staff call the customer within `refund.confirmCallWorkingDays` (default 4) working days and record
   the call and cause: `CUSTOMER`, `SELLER` or `COURIER`.
3. No money moves until the cause is classified and the call is confirmed.
4. After confirmation, the refund is payable by `refund.payAfterConfirmWorkingDays` (default 2)
   working days.
5. Working days exclude `calendar.weeklyOffDays` (default Friday and Saturday) and admin-managed
   `Holiday` dates. All deadlines are calculated in Asia/Dhaka.

Courier facts: Steadfast has no separate return fee. A handed-over parcel can incur one outbound
delivery charge. A booked parcel that was never picked up is not handed over and incurs no courier
charge. `pickedUpAt` and `pickedUpSource` record the verified/manual pickup fact.

## Amounts

| Payment | Stage | Cause | Customer refund | Delivery | Seller effect |
|---|---|---|---|---|---|
| Advance | not booked, or booked and not picked up | any | product + delivery | refunded | order credit voided; no fee or courier charge |
| Advance | picked up, not delivered | `CUSTOMER` | product only | kept and credited to seller | seller bears the courier charge; no fee |
| Advance | picked up, not delivered | `SELLER` | product + delivery | refunded | seller credit voided; return loss; claim not eligible |
| Advance | picked up, not delivered | `COURIER` | product + delivery | refunded | seller credit voided; return loss; claim eligible |
| Advance | delivered | `CUSTOMER` | product only | kept | fee reversed pro rata; credit reduced or seller due |
| Advance | delivered | `SELLER` / `COURIER` | product + delivery | refunded | fee reversed; credit reduced or seller due; claim for courier |
| COD | not booked / not picked up | any | nothing was paid | none | restock only |
| COD | picked up, not delivered | `CUSTOMER` | nothing was paid | none | return loss; soft COD risk mark |
| COD | picked up, not delivered | `SELLER` | nothing was paid | none | return loss only |
| COD | picked up, not delivered | `COURIER` | nothing was paid | none | return loss and lost goods; claim |
| COD | delivered | `CUSTOMER` | product price | not refunded | seller due equal to the amount paid; fee reversed |
| COD | delivered | `SELLER` / `COURIER` | product + delivery | refunded | seller due; fee reversed; claim if courier |

Return loss is information only. Steadfast deducts its real charge from the seller's Steadfast
balance; PlantHaat posts no ledger entry for return loss. Seller dues are created at Mark paid and
carry a mandatory `reasonCode` and `reasonText`, shown to the seller.

The COD collection-fee estimate is `courier.cod.feePercent × (COD amount − delivery charge)` per
Steadfast's published terms. The label remains an estimate until a payout line matches it.

## State machine

`REQUESTED → CALL_PENDING → CONFIRMED → PAYABLE → PAID`, with `REJECTED` and `CANCELLED` exits.
Every transition is compare-and-set and audit-logged. A paid case and its source refund/obligation
and ledger batch (`refund_case:<id>:paid`) are written in one transaction.

Customer-requested cases start in `CALL_PENDING` with cause `UNCLASSIFIED`. The customer sees
"to be confirmed" until a cause is confirmed; after confirmation they see only the product/delivery
breakdown, never seller dues, fees or internal causes.

## Customer request and tracking

The order page offers Request refund for:

- an advance order that is cancelled or failed delivery; and
- any delivered order inside `return.windowHours`.

The order tracking block shows the prepaid OTP notice for advance orders and the full-payment note for
COD orders while the parcel is in progress. The owner must verify Steadfast's OTP wording on a real
prepaid parcel before launch.

## Courier claims

A claim is opened automatically when a refund case is classified `COURIER` and is claim-eligible,
and can be opened manually by an admin. The admin claim packet contains the order summary, invoice,
consignment, tracking code/link, booking and pickup times, verified tracking history, COD or declared
amount, item description, available complaint/delivery photos and ready-to-copy English email text.
Recovered compensation is recorded for information only; Steadfast pays the merchant directly and no
ledger entry is created. The seller sees a read-only claim status and the note meant for them.

## Cancellation approval requests

When a verified poll shows `cancelled_approval_pending`, or a `cancel_request` webhook hint arrives,
the seller is notified immediately to approve the cancellation in the Steadfast panel. The order
state does not change. If it is still pending after `courier.cancelApprovalPendingHours` (default 48,
range 6-168), one admin issue is opened.

## Superseded setting

`courier.refundSlaDays` is kept readable for historical courier-failed rows but is hidden from the
Settings UI and superseded by the calendar-based refund-case deadlines.

## Open owner decisions

- Confirm the exact OTP wording and whether Steadfast sends an OTP for every prepaid parcel.
- Confirm whether a booked-but-not-picked-up cancellation is billed by Steadfast; the current design
  treats it as not handed over and adds no courier charge.
- Confirm the final customer-facing legal wording and review it with a lawyer.

## Security invariants (Part 1 remediation)

- A shop order can have at most one active case. Customer POST requires `Idempotency-Key`; the
  service uses a transaction-scoped advisory lock and the database partial unique active-case index.
  Terminal cases do not block a later case.
- Call, confirm, reject and pay mutations use the same shop-order lock and compare-and-set status
  transitions; terminal states cannot be reopened by a racing call.
- Complaint refunds create/link the same case. Legacy approve/reject/process/complete paths lock and
  re-check the case inside the transaction and return `REFUND_CASE_MANAGED` when they lose.
- Holiday dates are stored/read as UTC-midnight date-only values and validated by round trip.
- Customer responses are a safe whitelist: no internal reason code/text, seller due, fee, return
  loss, claim data or admin notes.
