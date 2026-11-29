# Steadfast live test (owner only)

Real parcels cost money and trigger real riders. The agent must never create one from code or tests.
Use only after the owner's Steadfast account is out of "booking on hold".

## 1. Connect
1. Seller > Courier: paste the live API key and secret. Expect "Connected" and the balance.
2. Confirm the automatic-pickup explanation; optionally save the rider note and shop pickup thana. Do not expect pickup address/contact inputs.
3. Copy the webhook URL and token into the Steadfast Webhook page. The token is shown only once and is seller-known; it proves the sender, not that the event is true.

## 2. Prepaid parcel (cod 0)
1. Place a test order paid by advance and verify the payment.
2. Seller confirms then packs. Expect PACKED + courier invoice/consignment/tracking code.
3. Open Pickup requests in the Steadfast panel and confirm a pickup request was created automatically by the booking. If it was not, stop and tell the owner.
4. Send a signed test webhook or wait for the real one. The webhook is only a hint: expect no status change immediately; a verified poll roughly a minute later should apply SHIPPED, then DELIVERED.
5. Check the admin order courier block: invoice, consignment, raw status, delivery charge. The webhook event should show its values as unverified until the poll confirms them.
6. Check the booking invoice includes a random suffix; do not use the old guessable `PH-<shopOrderNumber>` form.

## 3. COD parcel
1. Place a COD order, confirm, pack. Expect `cod_amount` equal to the shop order total (products + delivery the customer saw).
2. Change the COD amount or address in the Steadfast dashboard; expect a CONSIGNMENT_CHANGED admin issue.
3. Deliver; expect DELIVERED with `deliveredAtSource=COURIER` and the reported COD/charge stored.

## 4. Return request
1. Create a booked parcel, then cancel it before delivery.
2. Expect a return request (201 or 422 duplicate), "return pending", and **no restock yet**.
3. When Steadfast reports the return received, stock restores only if `courier.autoRestockOnReturnReceived` is on; otherwise the seller is asked to confirm.
4. A cancellation after delivery must be blocked and point to the normal return/complaint flow.

## 5. Webhook through HTTPS tunnel
1. Expose `PUBLIC_API_BASE_URL` with HTTPS.
2. Send one event from the Steadfast dashboard and check Admin > Courier > Webhook events: signature valid, stored as an unverified hint, and **no** order/settlement effect yet.
3. Confirm the verified poll roughly a minute later applies the real Steadfast state exactly once.
4. Replay the same body: expect 200 duplicate/no second event even if the `Idempotency-Key` header differs; a stale `updated_at` is ignored.
5. Send an event while the connection is admin-disabled: expect the same response as an unknown webhook and no event row. Confirm the seller cannot save/test/rotate/reconnect until an admin re-enables.
6. In Admin > Courier check the health counters and the masked webhook payload; use Reveal only when needed and confirm an audit row is written.

## What to record
- Exact raw payloads seen (without secrets).
- Whether the balance refusal wording is clear enough.
- Whether `partial_delivered` means COD was partially collected.
- Any payload shape not covered by the documentation.


## Settlement checks (Prompt 3)

1. **Prepaid parcel:** after DELIVERED, seller wallet should show one pending total (products + delivery - fee on products); after the return window it becomes available. No separate delivery bucket. Courier charge must not appear as a ledger reimbursement or deduction.
2. **COD parcel:** after DELIVERED, seller wallet shows the COD due (fee on products only); Steadfast pays the COD to the seller's Steadfast account. The seller breakdown shows the courier charge and the estimated 1% Steadfast COD fee. Confirm the ledger has no courier-charge entry.
3. **Failed/cancelled COD:** no platform fee and no due. Advance cancellation creates the same REFUND_REQUIRED obligation as a seller-marked failed delivery. A **verified courier cancelled/failed** advance order now creates one courier-failed REFUND_REQUIRED obligation (reason: awaiting return) without moving money; a later CANCELLED does not duplicate it. If it remains unprocessed after `courier.refundSlaDays` (default 3), Admin > Courier shows `COURIER_REFUND_OVERDUE`.
4. **Dues limit:** on a test shop, set `wallet.codDuesLimit` just below the accrued dues. Confirm the shop/products disappear from the storefront, cart checkout blocks with the generic unavailable message, and existing orders still move. Clear dues by manual payment; confirm the shop returns. Test grace: admin keeps it visible with a reason, then clears it.
5. **Payout reconciliation:** wait for a real Steadfast payout or use a non-production test account. Check Admin > Courier > Steadfast payouts for the lines, match state, actual charge and conflict flags. Confirm no seller ledger entry is created by reconciliation.
6. **Variance:** open Admin > Courier > Delivery variance after a few delivered parcels; check quoted vs actual, free-delivery label, CSV, and the prefilled rate override. The report must not change a balance.
7. **Withdrawal deadline:** request a withdrawal; confirm the seller sees "Pay by" and admin sees the due filter. Paying late must set the late flag; changing the setting must not move an existing request's deadline.
8. **Partial delivery:** if Steadfast ever reports it, resolve from Admin > Courier with a note + admin password. Choose fully delivered or failed; no adjusted amount is allowed. Check the audit log and that COD dues post once.

## Customer tracking and manual seller checks (Prompt 4 A/B)

1. Book a real parcel as a connected seller. Open the customer order page and confirm Pending ->
   Confirmed -> Packed with Asia/Dhaka timestamps, the Steadfast tracking code/link, and the ETA.
2. Send a real tracking update. Confirm the courier text appears verbatim under Courier updates and
   that Refresh is enabled only when its 60-second countdown ends.
3. Deliver through the courier. Confirm Delivered, one customer notification, and the latest courier
   event time on the Orders list.
4. With a manual seller, mark a parcel Shipped with courier Pathao, tracking code and an HTTPS link.
   Confirm the customer sees all three, edit the fields while SHIPPED, and confirm the admin history
   has one edit entry.
5. Try a `javascript:`/credentialed URL and a past date; both must be rejected. Confirm connected
   booked parcels hide the manual fields.

## Earnings report and lost-connection fallback (Prompt 4 C/E)

1. Deliver one COD and one prepaid parcel, then open Seller > Wallet > Earnings report for the same
   Dhaka date range. Compare gross sales, delivery collected, platform fee, courier charge and COD fee
   against the order detail and the wallet; confirm matched payout figures are labelled separately
   from estimates. Download and open the CSV.
2. Check the Steadfast stats card after a real booking/payout window. Confirm it either shows the
   reported success/cancellation figures or an honest “not available”, and does not block the page.
3. Disconnect a connection with a BOOKED parcel. Confirm the dialog shows the in-flight count and that
   the parcel is not cancelled. Reconnect and confirm the parcel still follows Steadfast.
4. Wait the configured fallback window after disconnecting with a booked parcel. Confirm the seller can
   mark it delivered with the normal proof and that Admin > Courier has `COURIER_FALLBACK_USED`.
5. If Steadfast later reports a different terminal status, confirm `COURIER_CONFLICT` is opened and
   nothing is reversed automatically.

## Refund and return policy checks (Part 2)

1. **Prepaid OTP:** deliver an advance parcel. Confirm whether Steadfast actually sends an OTP to the
   customer and whether the rider asks for it. The customer tracking page currently shows the owner
   wording "At delivery you will receive an OTP on your phone; give it to the delivery person." Change
   that copy only after this check.
2. **Cancellation approval:** cancel a booked parcel from the Steadfast panel so it shows an
   approval-pending state. Confirm the seller receives one notification asking them to approve the
   cancellation, the order status does not change, and after the configured hours Admin > Courier has
   one `COURIER_CANCEL_APPROVAL_PENDING` issue.
3. **Booked but not picked up:** cancel a booked parcel before pickup. Record whether Steadfast bills
   any charge. The policy currently treats it as not handed over and adds no courier charge.
4. **Customer cause end to end:** use a paid advance order, classify a customer cause, confirm the
   call, and check that the customer page shows "to be confirmed" before confirmation and the final
   product/delivery breakdown after it. Mark paid with a TrxID and check the customer notification.
5. **Claim packet:** classify a courier-caused failed pickup, open Admin > Courier > Courier claims,
   print the packet, download the CSV, copy the email text, and confirm it contains the invoice,
   consignment, tracking history and amounts but no secret. The seller sees the claim status and note.
6. **Return loss:** open the seller earnings report for a picked-up failed/cancelled parcel. Confirm
   the separate return-loss section shows the matched/payout charge when available and an estimate
   otherwise, and that the seller ledger has no return-loss entry.
