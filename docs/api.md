# Backend API Contract

Authoritative API behavior for the PlantHaat NestJS backend. This document describes
the current source implementation; historical notes belong in `progress.md`, and
server-side internals belong in `system-design.md`.

Base URL: `/api/v1`. Swagger UI: `/api/docs` when `ENABLE_SWAGGER=true`.

## 1. Global Behavior

- All normal JSON responses are wrapped as `{ "success": true, "data": ..., "meta"?: ... }`.
- Errors use `{ "success": false, "statusCode", "error": { "code", "message", "details"? }, "path", "timestamp", "requestId" }`.
- `X-Request-Id` is echoed or generated and included in errors.
- Validation uses class-validator/Zod, whitelists unknown input, rejects non-whitelisted fields, and reports `400 VALIDATION_FAILED`.
- CORS is credential-enabled and restricted by `CORS_ORIGINS`. Non-safe requests pass `OriginGuard`; BFF calls may use a matching `X-BFF-Key`.
- Rate limiting defaults to 100 requests per 60 seconds per resolved client IP and is disabled in `NODE_ENV=test`. Route-specific limits are listed below.
- Money is BDT `Decimal(12,2)`, serialized as strings. Commission rounds half-up to 2 decimal places per line.
- Dates are ISO-8601 UTC. IDs are UUID strings except numeric Steadfast location IDs and integer `districtId`.
- The public uploads path `/uploads/*` serves local storage only when the local driver is active.
- Swagger/OpenAPI can lag the controllers. Controllers and DTOs are authoritative; regenerate with `npm run docs:export`.

### Pagination

Offset pagination: `page` (default 1), `limit` (default 20, max 50), response meta
`{ page, limit, total, totalPages }`.

Cursor pagination is used by product lists and some public engagement lists; cursor
values are opaque and sort-bound. A tampered cursor returns `400 INVALID_CURSOR` with
meta `{ limit, nextCursor, hasMore, total? }`.

### Common Status Codes

| Code | Meaning |
|---|---|
| 200 | Successful GET/PATCH/PUT/DELETE unless noted |
| 201 | Created |
| 204 | Successful delete/logout/no-content |
| 400 | Validation, malformed input, invalid cursor |
| 401 | Missing/expired authentication |
| 403 | Role, origin, seller-approval, or permission failure |
| 404 | Resource not found |
| 409 | Duplicate, price/delivery changed, state conflict |
| 423 | Account locked |
| 429 | Rate limited |

## 2. Authentication and Authorization

API cookies:

- `ph_at`: access JWT, path `/`.
- `ph_rt`: refresh token, path `/api/v1/auth`.

Both are httpOnly and `SameSite=Lax`; `Secure` is set in production. Bearer access tokens
are also accepted. Roles are `CUSTOMER`, `SELLER`, `ADMIN`.

Refresh rotation is backend-authoritative. The old-row claim, successor creation, and
encrypted successor/grace metadata commit in one transaction, so parallel clients can receive
the same successor without an access-only partial result. Reuse outside grace revokes the
session family. A rare uncommitted-state conflict returns `409 CONFLICT` and may be retried.
Refresh failures clear cookies only for definitive 401/403 outcomes, not for 409, 429 or 5xx
responses.

Seller operational routes require an approved seller profile and an active shop through
`SellerApprovedGuard`. Admin users cannot purchase through customer routes.

Sensitive admin actions use short-lived reauthentication tokens:

- `POST /admin/settings/reauth` then `x-settings-reauth` on setting changes.
- Withdrawal destination reveal uses `x-settings-reauth`.
- Refund override/pay use `reauthToken` in the request body.

## 3. Health and Locations

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/health` | Public | DB round-trip, latency, uptime, timestamp |
| GET | `/health/ready` | Public | Same health payload after DB readiness check |
| GET | `/locations/districts` | Public | Districts, metro/inside-Dhaka/thana requirements |
| GET | `/locations/thanas?districtId=` | Public | Selectable thanas for a district |

## 4. Authentication and Account

| Method | Path | Auth | Notes |
|---|---|---|---|
| POST | `/auth/register` | Public | `email,password,name,phone?`; sets cookies; 5/hour |
| POST | `/auth/register/seller` | Public | Deprecated legacy seller signup; always `409 CONFLICT`. Use `/auth/register` (customer) then `POST /seller/application/submit` |
| POST | `/auth/login` | Public | `email,password`; 10/minute |
| POST | `/auth/refresh` | Public cookie | Rotates refresh session; 30/minute |
| POST | `/auth/logout` | Public | Revokes session family; 204 |
| POST | `/auth/logout-all` | Auth | Revokes all sessions; 204 |
| GET | `/auth/me` | Auth | Current public user |
| GET | `/auth/sessions` | Auth | Session list |
| DELETE | `/auth/sessions/:id` | Auth | Revoke one session; 204 |
| POST | `/auth/verify-email` | Public | `{ token }` |
| POST | `/auth/resend-verification` | Auth | 3/hour |
| POST | `/auth/forgot-password` | Public | Always reports sent; 3/hour |
| POST | `/auth/reset-password` | Public | `{ token,newPassword }`; revokes sessions |
| POST | `/auth/change-password` | Auth | `{ currentPassword,newPassword }`; revokes other sessions |

Password policy: 8–72 characters with lowercase, uppercase, digit and special character.

Account and address routes are authenticated:

| Method | Path | Notes |
|---|---|---|
| GET/PATCH | `/users/me` | Profile; PATCH supports `name`, `phone`, `notificationPrefs` |
| POST | `/users/me/avatar` | Multipart `file`; 5 MB |
| GET/POST | `/addresses` | List/create; Dhaka addresses require `thanaId`. `recipientName`/`phone` may be omitted on create; the server uses the authenticated account values, but a phone must exist in one of the two sources. |
| PATCH/DELETE | `/addresses/:id` | Update/delete |
| POST | `/addresses/:id/default` | Set default address |

## 5. Catalog, Products, Shops, Search

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/categories` | Public | Active category tree with product counts |
| GET | `/product-kinds` | Public | Kind field registry; cached 1 hour |
| GET | `/products` | Public | Filters, offset or cursor pagination, deterministic/random feed |
| GET | `/products/filter-options` | Public | Price/light/difficulty facets |
| GET | `/products/:slug` | Public | Detail; records a view |
| GET | `/products/:slug/related?limit=` | Public | Related products, 1–12 |
| POST | `/products/:id/view` | Public | UUID or slug; 60/minute; 204 |
| GET | `/shops` | Public | Paginated shops |
| GET | `/shops/:slug` | Public | Shop detail |
| GET | `/shops/:slug/products` | Public | Shop catalog with product query modes |
| GET | `/shops/:slug/delivery-quote?districtId=&cityScope=` | Public | Legacy public quote shape |
| GET | `/home` | Public | Banners and homepage sections |
| GET | `/home/highlights` | Public | ETag/304 and short public cache |
| GET | `/search/suggest?q=` | Public | Products/categories/shops; 2–50 chars; 60/minute |

Product list parameters include `q`, `category`, `shop`, price range, light, difficulty,
rating, sale, indoor, pet-safe, stock, delivery destination, sort, seed, page/limit or
cursor/includeTotal. Sorts are whitelisted: `newest`, `price_asc`, `price_desc`, `popular`,
`rating`, `random`.

## 6. Cart and Checkout

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/cart?districtId=&thanaId=` | Customer/Seller | Live prices, issues, shop groups, delivery quote |
| PUT | `/cart/items` | Customer/Seller | `{ variantId, quantity 1–20 }` |
| DELETE | `/cart/items/:variantId` | Customer/Seller | Remove line |
| DELETE | `/cart` | Customer/Seller | Clear cart |
| POST | `/checkout` | Customer/Seller | Required `Idempotency-Key`; 20/minute |
| POST | `/delivery-quote/preview` | Public | Up to 10 shops and 50 lines per shop; 20/minute |

`shops[].codAllowed` / `advanceAllowed` combine the platform `payment.cod.enabled` and
effective Advance status with the shop's acceptance and the COD amount limit. Checkout
still revalidates the selected method at order creation.

Checkout body: `addressId`, `paymentMethod` (`COD` or `ADVANCE`), optional `note`,
`expectedGrandTotal`, `expectedDeliveryTotal`.

Checkout recomputes product, stock, seller, shop, dues, vacation, courier and delivery
conditions. A changed delivery total returns `409 DELIVERY_CHARGE_CHANGED`; a changed grand
total returns `409 PRICE_CHANGED`. Replaying the same idempotency key returns the original
order. Guest preview lookups use a bounded live-quote lane; checkout/cart lookups use
cache/fallback while preview requests are in flight so checkout is not queued behind previews.

## 7. Orders

Customer/seller order routes:

| Method | Path | Notes |
|---|---|---|
| GET | `/orders` | Paginated order list with status/view filters |
| GET | `/orders/status-counts` | Lifecycle counts |
| GET | `/orders/:id` | Order detail |
| GET | `/orders/:id/shop-orders/:shopOrderId/tracking` | 10/minute; tracking meta is nested in `data` |
| POST | `/orders/shop-orders/:id/cancel` | Customer cancellation; only before `PACKED` and strictly within 2 hours of placement (else `409 CANCELLATION_NOT_ALLOWED`, including a lost pack race) |
| POST | `/orders/shop-orders/:id/confirm-receipt` | Customer early release where enabled |

Seller routes (`SELLER` plus approved-seller guard):

| Method | Path | Notes |
|---|---|---|
| GET | `/seller/orders` | Paginated shop orders |
| GET | `/seller/orders/:id` | Shop order detail |
| POST | `/seller/orders/:id/status` | Transition; body fields include status, notes, proof URLs, restock, courier/tracking data |
| PATCH | `/seller/orders/:id/manual-courier` | Manual courier while shipped and unbooked |
| GET | `/seller/cancellation-requests` | Paginated requests |
| POST | `/seller/cancellation-requests/:id/respond` | `{ approve, note? }` |

Admin order routes:

| Method | Path | Notes |
|---|---|---|
| GET | `/admin/orders` | Paginated |
| GET | `/admin/orders/:id` | Detail |
| POST | `/admin/orders/:id/status` | Transition |
| POST | `/admin/cancellation-requests/:id/respond` | Admin decision |
| GET | `/admin/stuck-orders` | Stuck/overdue sweep view |

Lifecycle: `PENDING → CONFIRMED → PACKED → SHIPPED → DELIVERED` with cancellation and
`FAILED_DELIVERY` branches; no transitions leave `DELIVERED` or `CANCELLED`.

Customer cancellation is allowed only while the shop order is `PENDING` or `CONFIRMED`
(before `PACKED`) and strictly within 2 hours of the original order placement. Exactly at the
2-hour boundary is rejected. The customer cancellation-reason/request workflow was removed;
seller/admin cancellation-request read/respond routes remain for legacy requests only.
Complaints can be created only after the shop order is `DELIVERED`.

## 8. Notifications, Wishlist, Reviews, Q&A

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/notifications` | Auth | Paginated; `unread` filter |
| GET | `/notifications/unread-count` | Auth | Count |
| PATCH | `/notifications/:id/read` | Auth | Mark one read |
| POST | `/notifications/read-all` | Auth | Mark all read |
| GET | `/wishlist` | Customer/Seller | Paginated |
| POST | `/wishlist/:productId` | Customer/Seller | Idempotent add |
| DELETE | `/wishlist/:productId` | Customer/Seller | 204 |
| GET | `/products/:slug/reviews` | Public | Rating/photos/sort; offset or cursor |
| POST | `/orders/items/:orderItemId/review` | Customer/Seller | Delivered purchase; one review per order item; no submission deadline |
| PATCH | `/reviews/:id` | Customer/Seller | Edit within 7 days of original creation; customer deletion is not supported |
| GET | `/seller/reviews` | Seller | Seller review list |
| POST | `/seller/reviews/:id/reply` | Seller | Reply |
| POST | `/seller/reviews/:id/report` | Seller | Report |
| GET | `/admin/review-reports` | Admin | Moderation queue |
| POST | `/admin/review-reports/:id/resolve` | Admin | Resolve report |
| POST | `/admin/reviews/:id/hide` | Admin | Hide |
| POST | `/admin/reviews/:id/unhide` | Admin | Unhide |

Notification payloads carry validated entity ids for deep links: `ORDER_PLACED` includes
`orderId` and the seller's `shopOrderId`; `ORDER_STATUS_CHANGED`/`ORDER_CANCELLED` include
both ids; complaint notifications include `complaintId` (plus `shopOrderId` where relevant).
Clients build internal routes from these ids per role and must not follow arbitrary URLs
from `data`; informational types (for example `ANNOUNCEMENT`) open a detail view instead.

Q&A public reads cover product questions, answers and replies under products/questions/
answers/reviews. Customer/seller writes cover questions, answers, replies and reports.
Seller reads unanswered/all questions. Admin reads and resolves content reports and can
hide/unhide content. Bodies are length-limited and HTML-stripped.

Customers can ask, answer, reply and report without email verification (final owner
policy); the account must still be `ACTIVE` and un-deleted. Sellers keep the email-
verification requirement before posting. Ownership, duplicate, hourly rate-limit,
moderation and report anti-spam checks still apply to unverified customers.

### Review submission and editing policy

- A review belongs to one genuine, delivered `OrderItem` owned by the authenticated customer.
- The owning `ShopOrder` must currently have status `DELIVERED`. Pending, cancelled and failed
  deliveries are rejected with `REVIEW_NOT_ALLOWED`.
- There is no time-based submission deadline; delivery age does not close review submission.
- Exactly one review is allowed per order item. `Review.orderItemId` is unique and the service
  also maps a concurrent unique violation to `REVIEW_ALREADY_EXISTS`.
- Review responses include `editableUntil` and `canEdit`, calculated from the review’s original
  `createdAt` plus seven days. Editing is permitted through that exact instant and rejected
  afterward with `REVIEW_WINDOW_CLOSED`. Editing never moves the deadline.
- Only the owning customer may edit their review. Customer deletion is prohibited: the DELETE
  endpoint is removed and no customer action can release the unique order-item slot. Admin
  hide/unhide and report moderation remain independent of the customer edit window.
- `Review.shopId` is captured from the original `ShopOrder.shopId`; later product shop changes do
  not rewrite historical seller attribution.
- Historical eligibility uses the order-item purchase snapshots. Product/variant records may be
  absent after catalog deletion; delivery/ownership checks remain mandatory.
- Refunds are per `OrderItem`, not per whole shop order. New refund records carry `orderItemId`;
  legacy NULL-item records keep their historical shop-order meaning and are not reassigned.
- An order item can have one active case and one completed refund. A new request is rejected after
  any completed partial or full refund. Multiple items in one shop order remain independent.
- Completed full refund for an item means the authoritative completed record covers its
  `OrderItem.lineTotal`: a `RefundCase` in `PAID` with matching `orderItemId` and
  `productRefund` (or legacy customer amount) at least the line total, or a `PROCESSED` legacy
  `Refund` with matching `orderItemId` and amount at least the line total.
- Completed full refunds block new item reviews and set `refundHiddenAt` on that item’s existing
  reviews. Records remain stored but are excluded from public listings, product/shop ratings and
  customer-visible rating summaries.
- Pending, approved-but-unpaid, rejected, cancelled and partial completed refunds do not trigger
  full-refund review handling. Partial and full refunds both permanently close further item refund
  eligibility.
- Refund amounts are capped at the item line total. Delivery charges are not part of an item-level
  refund. Cumulative partial aggregation is not supported.
- Item refund mutations and review creation are serialized by a transaction-scoped PostgreSQL
  advisory lock on the shop order, preventing concurrent refund/review visibility races.
- Admin legacy refund approval/process now rejects amounts above the item line total and checks
  completed refunds across both `Refund` and `RefundCase` inside the locked transaction.
- Admin seller bulk cancellation creates one refund per known order item. A shop-order-level
  refund is created only when the historical shop order has no item rows.
- NULL-item refunds remain a legacy compatibility path. They keep their existing shop-order
  threshold/visibility behavior, do not count twice with a linked case, and can conservatively
  block/hide all items in that shop order. They are never reassigned to a guessed item.

## 9. Seller Onboarding, Shop, Products, Finance

Seller onboarding is a single atomic submission; there is no server-side draft.
The wizard collects progress only in client memory and nothing is persisted,
visible to admins, public, or notified until the final submit succeeds:

| Method | Path | Notes |
|---|---|---|
| POST | `/seller/application/start` | Deprecated; always `409 CONFLICT` |
| GET | `/seller/application` | Read own application (`403 SELLER_PROFILE_MISSING` when none submitted) |
| PATCH | `/seller/application` | Deprecated; always `409 CONFLICT` |
| PATCH | `/seller/application/you` | Deprecated; always `409 CONFLICT` |
| PATCH | `/seller/application/personal` | Deprecated; always `409 CONFLICT` |
| PATCH | `/seller/application/shop` | Deprecated; always `409 CONFLICT` |
| POST | `/seller/application/payout/acknowledge` | Deprecated; always `409 CONFLICT` |
| POST | `/seller/application/documents` | Deprecated; always `409 CONFLICT` |
| DELETE | `/seller/application/documents/:id` | Deprecated; always `409 CONFLICT` |
| POST | `/seller/application/submit` | Atomic final submission (see below); `CUSTOMER` + verified email only |
| GET/POST | `/seller/payout-accounts` | Masked list/create |
| DELETE | `/seller/payout-accounts/:id` | Delete |
| GET/PATCH | `/seller/shop` | Read/upsert shop |
| POST/DELETE | `/seller/shop/vacation` | Set/clear vacation |
| GET | `/seller/delivery-conditions` | Nationwide inside/outside Dhaka conditions |
| PUT | `/seller/delivery-conditions/:condition` | Update condition |
| GET/POST | `/seller/delivery-zones` | Legacy zone list/create |
| PATCH/DELETE | `/seller/delivery-zones/:id` | Legacy zone update/delete |

Payment preferences: `PATCH /seller/shop` `acceptsCod` / `acceptsAdvance` are the
authoritative shop settings read by cart and checkout. COD is additionally gated by the
platform `payment.cod.enabled`, `order.codMaxAmount` and COD-risk checks; Advance also
requires the platform flag plus a live provider. The seller UI disables a control when its
platform flag is known to be off, and cart/checkout always re-check the platform flags so a
stored shop preference cannot bypass them. `GET /seller/delivery-conditions` now derives `paymentMode`
from those shop fields; the legacy per-condition `paymentMode` column is kept for older
clients but is not read by checkout. A legacy shop that accepts neither method reports
`paymentMode: null` rather than claiming a method is available.

`POST /seller/application/submit` accepts one complete payload:
`personal {fullName,sellerType,contactPhone,businessAddress,tradeLicenseNo?}`,
`shop {shopName,shopPhone,shopDescription?,pickupDistrictId,pickupThanaId?,shopAddress,logoUrl?,bannerUrl?,latitude?,longitude?}`,
`documents [{type,fileKey}]` (both `NID_FRONT` and `NID_BACK` required; keys must be
owned by the submitter) and optional `payoutAccounts[] {method,accountName,accountNumber,isDefault?}`.
The transaction creates or reuses the account's `DRAFT`/`REJECTED` profile, updates the user
name, creates/updates the shop with a unique slug, replaces documents and payout accounts
(encrypted/masked), attaches private document assets, and sets `PENDING` with
`submittedAt` set and `rejectionReason` cleared. Admins are notified only after commit
(failures are caught and logged). Errors: `403 EMAIL_NOT_VERIFIED`, `403
ADMIN_CANNOT_PURCHASE` (admins), `422 SELLER_APPLICATION_INCOMPLETE` (missing NID side),
`400 VALIDATION_FAILED` (bad payload, invalid/unowned documents, invalid payout),
`400 ADDRESS_THANA_REQUIRED` (Dhaka pickup without thana), `409
SELLER_APPLICATION_ALREADY_SUBMITTED` (already pending) and `409 CONFLICT` (approved or
suspended profile). No `SELLER` role is assigned at registration or submission.

An existing customer submits with the same authenticated user and email.
`SellerProfile.userId` is unique, so submit cannot create a second application, and a
`REJECTED` resubmission reuses the same profile and shop. Each successful submit records
exactly one `seller.application.submit` audit event after the transaction commits (actor,
role, entity, previous status and request metadata; rejected resubmissions also record the
transition `REJECTED` → `PENDING` without duplicating events). The user keeps the customer role
while pending or rejected. Admin approval upgrades that same account to `SELLER`; customer
catalogue, cart, checkout, order and review routes remain available to `SELLER`. Admin
seller list/detail/document routes exclude unsubmitted `DRAFT` profiles
(`SUBMITTED_PROFILE_WHERE`); legacy `APPROVED`/`SUSPENDED` fixtures without `submittedAt`
remain visible. Payout status is derived from actual `SellerPayoutAccount` rows (never
`payoutAcknowledgedAt`): no rows means `Pending`, rows mean `Complete`; skipping never
blocks submission and creates no placeholder. Wallet payout-account create/delete is
restricted to `APPROVED` sellers. Approval never demotes an administrator.

Seller product routes (`SELLER` plus approved-seller guard):

| Method | Path | Notes |
|---|---|---|
| GET/POST | `/seller/products` | List/create aggregate; optional create idempotency key |
| GET/PATCH/DELETE | `/seller/products/:id` | Detail/update/soft delete |
| POST | `/seller/products/:id/status` | `ACTIVE` or `INACTIVE` |
| POST | `/seller/products/:id/variants` | Create variant |
| PATCH/DELETE | `/seller/products/:id/variants/:variantId` | Update/delete |
| POST | `/seller/variants/:variantId/stock` | Delta/set stock with reason |
| POST | `/seller/products/:id/images` | Add image |
| PATCH/DELETE | `/seller/products/:id/images/:imageId` | Update/remove |

Product create/update requires a category and product name. The atomic editor save (when
`variants` or `images` is sent) also requires at least one priced variant; a publishable listing
needs an image and an active variant. A legacy basics-only create still makes a draft without a
variant. Description and all kind-specific detail fields are optional. The optional common
`attributes.additionalInfo` text is accepted for every kind and is rendered on the product
page when present.

Seller analytics, earnings and wallet:

| Method | Path | Notes |
|---|---|---|
| GET | `/seller/dashboard` | Dashboard summary |
| GET | `/seller/analytics/overview` | Date range |
| GET | `/seller/analytics/panels` | Date range |
| GET | `/seller/earnings` | Approved seller only |
| GET | `/seller/earnings-report` | Date range; approved seller |
| GET | `/seller/earnings-report/export` | CSV; approved seller |
| GET | `/seller/wallet` | Wallet summary |
| GET | `/seller/wallet/transactions` | Paginated |
| GET/PUT | `/seller/wallet/payout-profile` | Payout profile |
| GET/POST | `/seller/wallet/withdrawals` | List/request; 20/minute; optional idempotency key |

## 10. Payments, Advance, Refunds, Complaints

Customer/seller advance-payment routes:

| Method | Path | Notes |
|---|---|---|
| GET | `/advance-payments/orders/:orderId` | Intent, providers, submissions, remaining |
| POST | `/advance-payments/orders/:orderId/submissions` | `provider, trxId, senderNumber, proofUrl?`; 30/minute |
| GET | `/seller/orders/:id/advance-payment` | Seller read-only status |

Admin advance routes:

| Method | Path | Notes |
|---|---|---|
| GET | `/admin/advance-payments` | `pending` or `sla` filter |
| POST | `/admin/advance-payments/:id/verify` | `{ amountReceived }` |
| POST | `/admin/advance-payments/:id/reject` | `{ reason }` |
| GET | `/admin/advance-refunds` | Refund obligations |
| POST | `/admin/advance-refunds/:id/complete` | `{ refundTrxId }` |

Advance states: `UNPAID`, `PENDING_VERIFICATION`, `PAID`, `REJECTED`, `EXPIRED`,
`PARTIALLY_REFUNDED`, `REFUNDED`. Late submission is accepted through the configured grace.

Generic admin payments:

- `GET /admin/payments?status=&method=&order=&from=&to=&page=&limit=`
- `GET /admin/payments/:id`

Refund and complaint routes:

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET/POST | `/refunds/cases` | Customer/Seller | POST requires `Idempotency-Key`; `shopOrderId` + `orderItemId` (single-item orders may infer the item); reason codes |
| GET | `/refunds/cases/:id` | Customer/Seller | Detail |
| GET | `/complaints` | Customer/Seller | Paginated |
| POST | `/complaints` | Customer/Seller | Delivered order only; type, description, attachments; 20/minute |
| GET | `/complaints/:id` | Customer/Seller | Detail |
| POST | `/complaints/:id/comments` | Customer/Seller | Comment/attachment |
| GET | `/seller/complaints` | Seller | Seller list |
| GET | `/seller/complaints/:id` | Seller | Detail |
| POST | `/seller/complaints/:id/comments` | Seller | Reply |
| GET | `/admin/refunds` | Admin | Legacy refund list |
| POST | `/admin/refunds/:id/approve` | Admin | Legacy; adopted cases return conflict |
| POST | `/admin/refunds/:id/reject` | Admin | Legacy |
| POST | `/admin/refunds/:id/process` | Admin | Legacy processing |
| GET | `/admin/refund-cases` | Admin | Workbench filters/search |
| GET | `/admin/refund-cases/:id` | Admin | Detail |
| POST | `/admin/refund-cases/:id/calls` | Admin | Call outcome |
| POST | `/admin/refund-cases/:id/confirm` | Admin | Cause/amount/reauth |
| POST | `/admin/refund-cases/:id/pay` | Admin | Payment/transaction/reauth |
| POST | `/admin/refund-cases/:id/reject` | Admin | Rejection reason |
| POST | `/admin/refund-cases/:id/cancel` | Admin | Cancel reason |
| GET | `/admin/complaints` | Admin | Dispute queue |
| GET | `/admin/complaints/:id` | Admin | Detail |
| POST | `/admin/complaints/:id/status` | Admin | Status |
| POST | `/admin/complaints/:id/resolve` | Admin | Resolve |
| POST | `/admin/complaints/:id/decision` | Admin | Decision/refund fields |
| POST | `/admin/complaints/:id/comment` | Admin | Comment |

The complaint conversation is the existing `ComplaintComment` thread (not a new messaging
system). Customer and admin detail responses include non-internal comments with attachments;
seller detail now includes non-internal comments with attachments and refunds. Internal admin
comments remain hidden from customer and seller. `POST /admin/complaints/:id/decision` keeps
its existing refund/replacement/fund-release effects and returns the updated complaint so
clients can update without a reload. `RETURN_TO_SELLER` closes the complaint and releases any
held seller funds; it does not book a courier return or create a return shipment.

## 11. Delivery Rates and Courier

Public delivery preview is listed in §6. Admin delivery-rate routes:

| Method | Path | Notes |
|---|---|---|
| GET | `/admin/delivery-rates/cache` | Filter by route/source/stale |
| GET | `/admin/delivery-rates/cache/export` | CSV payload |
| POST | `/admin/delivery-rates/cache/pin` | Pin cached rows as overrides |
| POST | `/admin/delivery-rates/cache/refresh` | Queue stale refresh |
| GET | `/admin/delivery-rates/cache/refresh/:id` | Refresh status |
| GET | `/admin/delivery-rates/health` | Quote/cache health |
| GET | `/admin/delivery-rates/mapping` | District mapping |
| PATCH | `/admin/delivery-rates/mapping/:districtId` | Set/clear Steadfast location |
| GET | `/admin/delivery-rates/thanas` | Thana selectability |
| PATCH | `/admin/delivery-rates/thanas/:id` | Update thana |
| GET/POST | `/admin/delivery-rates/overrides` | List/create overrides |
| DELETE | `/admin/delivery-rates/overrides/:id` | Delete override; 204 |
| GET | `/admin/delivery-rates/overrides/export` | CSV |
| POST | `/admin/delivery-rates/overrides/import` | CSV import, dry-run supported |
| POST | `/admin/delivery-rates/warm-up` | Warm quote cache for a shop |

Seller courier routes (approved seller; 5/minute):

- `GET /seller/courier`, `/stats`, `/claims`
- `PUT /seller/courier/connection`, `POST /test`, `PUT /pickup`
- `POST /seller/courier/webhook/rotate-token`
- `DELETE /seller/courier/connection`

Admin courier routes cover connections (enable/disable), issues, payouts/sync, variance,
health, booking failures/reveal, webhooks/reveal/replay, claims/list/detail/packet/update.

Public webhook: `POST /webhooks/steadfast/:publicId` (120/minute). It requires the
connection webhook bearer token and `x-signature` HMAC-SHA256 over the raw body, enforces a
64 KB body cap, deduplicates events, and ignores stale retries.

## 12. Admin Operations

Admin user/seller/shop/product/category controls:

- `GET/POST /admin/users`, `GET /admin/users/stats`, `GET /admin/users/:id`,
  suspend/reactivate.
- `GET /admin/sellers`, detail, approve/reject/suspend/bulk-cancel/reactivate, private
  document stream (proxied through the authenticated admin endpoint).
- `GET /admin/suspended-sellers/open-orders`.
- `GET /admin/shops`, suspend/reactivate, dues-grace set/clear.
- `GET /admin/products`, approve/reject/remove.
- CRUD `/admin/categories`.
- `GET /admin/audit-logs` (newest first; `entityType`, `action`, `actorId`, `page` and
  `limit` are optional filters/pagination; omitting filters returns all available logs).
- `POST /admin/uploads/storage-check`.

Canonical counts (`GET /admin/users/stats`): `allUsers` counts non-deleted users by account
role; `customers` and `admins` are role counts; `sellers` counts all `SELLER` accounts;
`approvedSellers` requires role `SELLER` and an `APPROVED` seller profile;
`pendingApplications`/`rejectedApplications` count submitted seller profiles by status;
`suspendedSellers` counts suspended profiles. Registration is always `CUSTOMER`; a pending or
rejected applicant is still a customer and not an approved seller. Suspension does not restore
the customer role.

Approval gates: operational admin shop/seller controls (dues-grace set/clear, shop
suspend/reactivate, seller suspend/reactivate/bulk-cancel, payouts create/update, dues
payments and adjustments) require an `APPROVED` seller profile and otherwise return
`403 SELLER_NOT_APPROVED`. Viewing applications/documents, approve and reject remain
available; wrong-state lifecycle transitions return `409 CONFLICT`. Rejected resubmission
keeps the shop and account unapproved until an admin approves.

Admin content/settings/operations:

- Settings: `GET /admin/settings`, `POST /admin/settings/reauth`,
  `GET /admin/settings/registry`, `GET /admin/settings/history`, `PATCH /admin/settings`.
- Public settings: `GET /settings/public` (whitelisted keys only).
- Banners/homepage sections: list/create/reorder/duplicate/update/delete.
- Announcements: list/create/update/delete.
- Calendar holidays: settings, create/update/delete, import preview/import.
- COD risk: list/detail/status/whitelist.
- Commission rules: list/effective/create/update/delete.
- Reconciliation: `GET /admin/reconciliation?from=&to=`.
- Payouts: list/create/update, seller ledger/balance, dues payments, adjustments.
- Withdrawals: list, destination reveal (reauth), pay, reject.

## 13. Uploads

| Method | Path | Auth | Notes |
|---|---|---|---|
| POST | `/uploads/images` | Auth | 5 MB; JPEG/PNG/WebP/HEIC/HEIF; purpose required; 30/minute |
| POST | `/uploads/drafts/discard` | Auth | Up to 20 draft URLs |
| POST | `/uploads/documents` | Seller | 10 MB; PDF/images; private; 10/minute |

Images are MIME-sniffed, re-encoded to WebP with EXIF rotation and dimension caps.
Documents are private and only streamed to authorized admins through the authenticated admin
endpoint; signed storage URLs are fetched server-side and never sent to the browser.

## 14. Realtime

- `POST /realtime/ticket` (Auth, 10/minute) returns `{ ticket, expiresInSeconds, url }`.
- Socket.IO namespace: `/realtime`.
- Handshake uses `auth.ticket`; tickets are one-time, hashed at rest, and short-lived.
- Client-to-server events are not supported in v1.
- Server events: `notification:new`, `notification:unread_count`, `notification:refresh`,
  `session:revoked`.
- Limits: per-user connection cap, max connection age, handshake rate limit, origin
  allow-list.
- The ticket store is in-memory and therefore not safe for multi-instance deployments
  without a shared store.

## 15. Settings That Affect API Behavior

Important settings groups:

- `payment.*`: COD, advance, provider enablement/numbers, instructions, expiry, SLA, grace.
- `order.codMaxAmount`, `order.sellerConfirmTimeoutHours`.
- `return.*`: return window, early release, photo requirement, dispute behavior.
- `payout.*`, `withdrawal.*`: wallet and payout behavior.
- `delivery.quote.live.enabled`, `delivery.fallback.*`, `delivery.eta.*`.
- `courier.steadfast.required`.
- `commission.default`, `product.autoApprove`.
- `security.*`: session lifetimes and related controls.
- `home.highlights.*`.
- `review.windowDays` is retired. It is removed from the registry, seed and admin UI; existing
  database rows are ignored by runtime and are not exposed through settings responses.

Public settings are explicitly whitelisted and must not expose sensitive payment numbers,
commission, wallet limits or security values.

## 16. Known API Gaps

- OpenAPI can lag newer seller onboarding routes; regenerate before publishing.
- The runtime error envelope includes `requestId`, but some older examples omit it.
- `RealtimeTicketDto` has a stale example URL shape; the runtime value comes from
  `REALTIME_PUBLIC_URL`.
- Public product/shop delivery quotes still use legacy delivery-zone resolution while
  cart/checkout use nationwide shop conditions plus courier quotes; prices can differ.
- Generic admin payout endpoints use a legacy single-sided ledger path, unlike the balanced
  seller-wallet flow. Treat reconciliation carefully.
- Online payment gateway enums exist for legacy/design reasons, but checkout supports only
  `COD` and `ADVANCE`.
- Messaging is schema-only; there are no messaging endpoints.

Related documentation: [system-design.md](system-design.md), [progress.md](progress.md).
