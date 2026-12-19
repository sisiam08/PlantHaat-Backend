# Backend System Design

Server-side architecture for the PlantHaat NestJS API. API routes and payload contracts
belong in `api.md`; development history belongs in `progress.md`.

## 1. Runtime and Architecture

- NestJS 11, TypeScript strict, ESM, Prisma 7, PostgreSQL via `@prisma/adapter-pg`.
- Bootstrap configures raw request bodies, helmet, CORS, cookies, static uploads and
  Swagger, then listens on `PORT`.
- In production, `AdminBootstrapService` runs on application bootstrap (after Prisma
  connects) and idempotently ensures the configured `ADMIN_EMAIL` account exists. It creates
  a missing ACTIVE `ADMIN` with the existing Argon2id hashing, leaves an existing admin
  untouched, refuses to promote a non-admin (failing startup with an actionable message), and
  resolves concurrent creates through the unique email (`P2002` re-read).
- Global prefix `/api/v1`.
- Global guards: throttler, origin, JWT and roles.
- Global filter/interceptors: exception filter, logging and response envelope.
- DTO validation whitelists input, rejects unknown keys, transforms values and converts empty
  strings to `null`.
- Runtime ESM output is loaded through `tsx`; the generated Prisma client uses `import.meta`
  and extensionless imports.

The application is organized by domain modules with thin controllers and service-owned
business logic. Cross-module events keep notifications, search and cache invalidation
decoupled.

| Domain | Responsibilities |
|---|---|
| Identity | Auth, users, addresses, locations, notifications, mail |
| Supply | Sellers, categories, products, Q&A, content, availability |
| Commerce | Cart, delivery quote, orders, commissions, manual advance payments |
| Money/risk | Ledger, payouts, wallet, refunds, complaints, COD risk, reconciliation |
| Operations | Courier, calendar, health, uploads, settings, audit, realtime, search, admin, analytics, announcements |

## 2. Data Model and Migrations

The authoritative schema is `prisma/schema.prisma`; migrations are committed and additive.
Never edit an applied migration.

Major model groups:

- **Identity:** `User`, `RefreshSession`, `AuthToken`, lockout fields and soft-delete state.
- **Locations:** `District`, `Thana`, `Address`, `PhoneRiskProfile`.
- **Sellers/shops:** `SellerProfile`, documents, payout accounts, `Shop`, delivery zones and
  zone-district joins.
- **Courier:** encrypted connections, quote cache, booking attempts, webhook events,
  tracking events, courier jobs, payout lines and variance alerts.
- **Catalog:** category tree, products, variants, images, inventory logs.
- **Commerce:** cart, cart items, orders, shop orders, order items, status history and
  cancellation requests.
- **Payments/refunds:** payment records, intents, intent allocations, submissions, refund
  obligations, refunds, refund cases and courier claims.
- **Money:** commission rules, append-only ledger entries and payouts.
- **Engagement/content:** reviews, review images, questions, answers, replies, reports,
  complaints, attachments and comments.
- **Operations/settings:** notifications, audit logs, announcements, banners, homepage
  sections, system settings/history and uploaded assets.
- **Schema-only:** conversations/messages exist in the schema, but messaging endpoints are
  not implemented.

Key invariants:

- Handwritten SQL adds trigram indexes, stock/price/quantity/rating checks, one default
  address per user, one pending cancellation per shop order, and partial unique indexes for
  active refund cases and replacement shop orders.
- Product min/max price, stock, rating and sold counts are denormalized and recomputed in
  transactional aggregate helpers.
- Shop and shop-order rating/settlement/courier fields are snapshots used by reports and
  ledger flows.
- Ledger entries are append-only and use deterministic event/idempotency keys.
- `20261209130000_refresh_successor_grace` adds nullable refresh-successor fields. It is
  applied to the test database; it is not applied to the development database in the current
  workspace state.

`db:migrate:all` applies migrations to the configured dev and test databases after host and
database allow-list checks. Non-test writes require the explicit `--allow-dev` flag and
`ALLOW_DEV_DB_WRITE=YES_I_UNDERSTAND`.

## 3. Authentication and Sessions

- Access is a short-lived JWT in `ph_at` or `Authorization: Bearer`.
- Refresh is an opaque `sessionId.secret` token in `ph_rt`.
- Cookies are httpOnly, `SameSite=Lax`, with `Secure` in production.
- Session policy comes from settings: access 15 minutes; customer sliding/absolute 30/90
  days; seller 14/60; admin 7/30; rotation grace 30 seconds with a 5-second protocol floor.
- Refresh rotation is family-based and transactionally atomic. A conditional claim of the old
  row, successor creation, and the encrypted successor/grace metadata write commit together in
  one Prisma transaction. Parallel callers that lose the claim receive the committed successor
  inside grace. A rotated row without valid successor metadata is never returned as an
  access-only success; it ends the session. Reuse outside grace revokes the family.
- Logout revokes a family; logout-all, password reset/change and account suspension revoke
  all sessions.
- Email-verification and password-reset tokens are random, SHA-256 hashed at rest, and
  expiring.
- Login lockout: five failed attempts trigger a 15-minute lock; suspended accounts are
  denied.
- Seller onboarding requires verified email, and sellers must be verified before posting Q&A.
  Customer Q&A (ask, answer, reply, report) does not require verification. Checkout does not
  currently enforce email verification.
- Admin and BFF boundaries are enforced by role/origin guards. BFF IP forwarding is trusted
  only with a matching shared BFF key.
- Sensitive actions use short-lived, single-use reauthentication tokens.

## 4. Catalog, Sellers, Inventory

- `Category.productKind` may be null (“not set”) or an explicit kind including `GENERIC`.
- The product-kind registry is the source of truth for kind-specific fields, validation and
  public field metadata. Kind-specific detail fields are optional; only a name, category,
  priced variant and the publish-time image/active-variant checks are essential. Every kind
  also accepts an optional common `attributes.additionalInfo` text for storefront display.
- Category changes propagate kinds only to descendants/products still carrying the old
  default; deletion is blocked while children or products exist.
- Seller onboarding is one atomic submission: `POST /seller/application/submit` is the only
  write path (the legacy incremental draft endpoints and `/auth/register/seller` always
  return `409 CONFLICT`). Wizard progress lives only in client memory; leaving, refreshing
  or closing the tab before submitting abandons it permanently with no server draft. The
  submit transaction creates/reuses the `DRAFT`/`REJECTED` profile, upserts the shop
  (unique slug), replaces documents/payout accounts, attaches owned document assets, and
  sets `PENDING`; admin notification happens post-commit with caught/logged failures. The
  unique `SellerProfile.userId` guarantees one application per account, and payout status
  is derived from actual `SellerPayoutAccount` rows, not acknowledgment timestamps.
- Admin approval activates the seller, shop and same user account atomically by upgrading the
  user to `SELLER`. Customer-facing routes accept both `CUSTOMER` and `SELLER`, so approved
  sellers retain shopping. Suspension can bulk-cancel open orders.
- Shops must have at least one payment method and valid delivery configuration. Pickup
  district/thana membership is validated.
- Public visibility requires an active shop, approved seller, no dues hiding, and vacation
  rules satisfied.
- Product activation requires at least one active variant, an image, a valid category/name and
  an active courier connection when required. Kind-specific detail fields are optional.
  Auto-approval follows `product.autoApprove`.
- Stock changes use guarded atomic updates; stock never goes negative. Inventory logs,
  aggregate recomputation and low-stock notifications accompany changes.
- Checkout decrements stock and records inventory events transactionally; cancellation,
  expiry and failed advance flows restock.

### Reviews

- Review submission requires a genuine order item owned by the authenticated customer and a
  `ShopOrder.status = DELIVERED`. There is no submission deadline.
- Pending, cancelled and failed-delivery orders cannot be reviewed.
- One review per order item is enforced by validation and the unique `Review.orderItemId`
  constraint; concurrent unique violations map to `REVIEW_ALREADY_EXISTS`.
- Customer edits are allowed only through `createdAt + 7 days`. The deadline is fixed from the
  original creation timestamp; updating never extends it. Admins are not restricted by the
  customer edit window.
- Customer deletion is prohibited. The customer DELETE route and service path are removed; no
  customer action can release the order-item review slot.
- `Review.shopId` is copied from the original `ShopOrder.shopId`. Later product shop changes do
  not rewrite historical seller attribution, and shop ownership is not transferred by current
  application flows.
- `Review.productId` is nullable with `onDelete: SetNull`. Review eligibility uses order-item
  snapshots (`productName`, `variantName`), shop order delivery, and customer ownership, so a
  delivered historical purchase remains reviewable after product/variant deletion. Product
  deletion never fabricates missing catalog data.
- Refunds are per order item. `Refund` and `RefundCase` have optional `orderItemId`; legacy rows
  without it retain their old shop-order meaning and are not reassigned.
- One active case and one completed refund are allowed per item. A completed partial or full
  refund permanently closes further item refund eligibility. Different items in the same shop
  order remain independent.
- Refund creation/completion and review creation share the transaction-scoped PostgreSQL
  advisory lock on the shop order; review visibility checks and refund hiding cannot interleave
  across application instances.
- Admin legacy approval/process checks the item amount cap and completed refunds across both
  tables inside that lock. Admin seller bulk cancellation creates per-item refunds when item
  snapshots exist; only historical item-less orders use a shop-order refund.
- NULL-item refunds are compatibility records only. They retain shop-order-level meaning, never
  map to a guessed item, and conservatively affect the whole shop order.
- Item refund amounts are capped at `OrderItem.lineTotal`; delivery is not part of an item-level
  refund. Failed, rejected, cancelled and unpaid attempts do not count as completed.
- Completed full item refunds block new reviews and set `refundHiddenAt` on that item’s existing
  reviews. Public listings, product/shop ratings and analytics exclude those reviews while
  records and moderation history remain stored. Completion is proven by a single authoritative
  record:
  - `RefundCase.status = PAID` for the same `orderItemId` with product refund (or legacy customer
    amount) at least `OrderItem.lineTotal`, or
  - legacy `Refund.status = PROCESSED` for the same `orderItemId` with amount at least
    `OrderItem.lineTotal`.
- Pending, approved-but-unpaid, rejected, cancelled and partial refunds do not trigger
  full-refund review handling. Cumulative partial-refund aggregation is not implemented.
- `review.windowDays` is retired: no registry entry, seed row or admin field; existing database
  rows remain inert and are omitted from settings responses.

## 5. Cart, Checkout, Orders, Delivery

- Cart is one per user. Adding/updating lines enforces the configured max quantity, blocks
  own-shop products and unavailable shops, and snapshots price.
- Cart view recomputes live price, stock, shop and delivery issues.
- Checkout requires an idempotency key and returns the existing order on replay.
- Checkout validates address ownership, cart state, product/variant/seller/shop availability,
  dues/vacation, stock, courier requirements, delivery conditions and quote.
- Server totals are authoritative. Changed expected totals return a conflict with changed
  lines.
- COD is gated by global enablement, maximum amount and COD risk. Advance is gated by global
  and provider settings. Shop-level `acceptsCod`/`acceptsAdvance` are the authoritative seller
  preferences; checkout re-reads them and rejects the whole multi-shop cart if any shop blocks
  the selected method. The legacy per-condition `paymentMode` is not used for eligibility.
- Order creation runs in a transaction: order, shop orders, items, stock decrement/logs,
  status history, payment records, optional payment-intent allocations and cart cleanup.
- The order state machine is central. Transitions are atomic and write history. Courier
  booking happens on `PACKED → SHIPPED`; delivery proof, restock, payment/ledger effects,
  COD-risk signals and notifications are handled in transition logic.
- Dispute `RETURN_TO_SELLER` closes the complaint and releases held seller funds. There is no
  return-shipment/receipt domain flow yet, so it does not book a courier return; role UIs state
  that no return shipment was arranged.
- Customer cancellation is allowed only before `PACKED` (so `PENDING`/`CONFIRMED`) and strictly
  within 2 hours of order placement; the boundary is rejected. The guarded transition uses a
  conditional `updateMany where status = from`, so a racing pack cannot be cancelled afterwards.
  The customer cancellation-request workflow is retired; seller/admin legacy read/respond stays.
- Stale pending orders auto-cancel after the seller-confirm timeout. Hourly stuck-order sweeps
  use advisory locks, queue notices/reminders, and eventually flag admin action.
- Customer early release is optional and blocked by an open dispute.
- Cart/checkout delivery uses shop nationwide conditions plus pickup/destination thana Dhaka
  zone data. Rate precedence is admin override, fresh cache, live quote when enabled, stale
  cache, then configured fallback. An unconfigured fallback is unavailable, not free.
- Public product/shop delivery quote still uses the legacy delivery-zone resolver, so public
  quote display can differ from checkout pricing. Treat this as a known product gap.
- Courier quote resolution maps locations to Steadfast IDs, applies weight rounding,
  quantity weighting and seller extra-charge thresholds.
- The live quote client has timeout, single-flight protection, rate limiting, circuit
  breaker, daily limits and SSRF-safe URL checks.

## 6. Courier Integration

- Steadfast booking is attempted only when a seller has an active connection.
- Booking data is sanitized and validated, COD amount is sent only for COD, rider notes are
  composed, attempts are persisted, invoices are reused, duplicates are detected, and pickup
  delay jobs are scheduled.
- Webhooks require a bearer webhook token and HMAC-SHA256 signature over raw bytes. They
  enforce timestamp/replay rules, per-connection rate limits, deduplication and asynchronous
  processing.
- Courier status mapping is centralized so webhook and polling cannot disagree. Terminal
  states stop transitions; unknown states create issues.
- Courier payout sync, variance alerts, retention cleanup, failed-auth cooldown and claims are
  server-side operations.

## 7. Payments, Settlement, Ledger, Refunds

- Manual advance providers are bKash, Nagad, Rocket and Upay. Effective provider details
  require both global advancement enablement and provider enablement with a valid number.
- Checkout snapshots provider numbers, instructions, warning, account note, verification text,
  expiry, SLA and late grace onto the intent.
- Buyer submissions include provider, transaction ID, sender number and optional proof. Proof
  must be an image uploaded through PlantHaat storage under the buyer’s payment prefix.
- Admin verification compares cumulative verified amount with the amount due. Underpayment is
  rejected, exact payment is paid, overpayment creates a refund obligation. Late payment either
  reinstates stock or creates a refund obligation when stock is gone.
- Unpaid expiry cancels orders/shop orders and restocks. SLA alerts notify admin/customer.
- The payment-provider interface exists, but no live online gateway adapter is implemented.
- The balanced ledger is append-only and event-keyed. Advance receipt moves buyer receipts to
  platform holdings; delivery moves holdings to seller pending plus platform commission. COD
  records commission receivable and can deduct from seller available.
- Seller release runs every five minutes and on bootstrap. It row-locks shop orders, skips
  open disputes, and moves pending funds to available at release time.
- Seller withdrawals reserve available funds, validate destination/cooldown/dues, and move to
  paid-out or back to available on rejection. Admin legacy payouts still use a single-sided
  ledger path and do not write balanced account entries.
- Complaints/disputes require a `DELIVERED` shop order and enforce return windows, photo rules
  and duplicate-open rules. Delivered advance orders place funds on hold. Admin decisions
  create refunds/refund cases or replacements.
- Refund eligibility and policy computation cover customer/product/delivery amounts, fee
  reversal, seller due/credit, return loss, risk marking and courier claim eligibility.
- Refund cases flow request → call attempts → confirm → payable → paid, with deadlines,
  unique transaction IDs and reauthentication for override/pay.
- COD risk normalizes phone numbers, fingerprints addresses and applies watch/block rules;
  it is a deterrent, not identity verification.

### Refund and return policy

The admin refund workbench is the only place where money moves for refunds. A customer request
or system-created case starts in `CALL_PENDING` with cause `UNCLASSIFIED`; no money moves
until staff record the call/cause and confirm the case. The flow is
`REQUESTED → CALL_PENDING → CONFIRMED → PAYABLE → PAID`, with `REJECTED` and `CANCELLED`
exits. Every transition is compare-and-set and audit-logged. A paid case, source
refund/obligation and ledger batch are written in one transaction.

Deadlines use `refund.confirmCallWorkingDays` (default 4) and
`refund.payAfterConfirmWorkingDays` (default 2), excluding `calendar.weeklyOffDays` and
admin-managed holidays in Asia/Dhaka.

| Payment | Stage | Cause | Customer refund | Delivery | Seller effect |
|---|---|---|---|---|---|
| Advance | not booked, or booked and not picked up | any | product + delivery | refunded | order credit voided; no fee or courier charge |
| Advance | picked up, not delivered | customer | product only | kept and credited to seller | seller bears courier charge; no fee |
| Advance | picked up, not delivered | seller | product + delivery | refunded | seller credit voided; return loss; claim not eligible |
| Advance | picked up, not delivered | courier | product + delivery | refunded | seller credit voided; return loss; claim eligible |
| Advance | delivered | customer | product only | kept | fee reversed pro rata; credit reduced or seller due |
| Advance | delivered | seller/courier | product + delivery | refunded | fee reversed; credit reduced or seller due; courier claim |
| COD | not booked / not picked up | any | nothing paid | none | restock only |
| COD | picked up, not delivered | customer | nothing paid | none | return loss; soft COD risk mark |
| COD | picked up, not delivered | seller | nothing paid | none | return loss only |
| COD | picked up, not delivered | courier | nothing paid | none | return loss and lost goods; claim |
| COD | delivered | customer | product price | not refunded | seller due equal to amount paid; fee reversed |
| COD | delivered | seller/courier | product + delivery | refunded | seller due; fee reversed; claim if courier |

Return loss is informational. Steadfast deducts its real charge from the seller’s Steadfast
balance; PlantHaat posts no ledger entry for return loss. Seller dues are created when the case
is marked paid and carry a mandatory reason code/text visible to the seller.

Courier claim facts: Steadfast has no separate return fee. A handed-over parcel can incur one
outbound delivery charge; a booked parcel never picked up is not handed over and incurs no courier
charge. `pickedUpAt`/`pickedUpSource` record the verified/manual pickup fact. Recovered
compensation is informational; Steadfast pays the merchant directly and no ledger entry is posted.
A `COURIER`-classified claim-eligible refund opens a claim automatically; admins can also open one
manually.

Security invariants: at most one active case per shop order; customer POST requires an idempotency
key; service uses a transaction-scoped advisory lock and the partial unique active-case index;
terminal cases cannot be reopened by racing calls. Complaint refunds create/link the same case;
legacy approve/reject/process paths re-check inside the transaction and return
`REFUND_CASE_MANAGED` when they lose. Customer responses never expose internal cause/text, seller
dues, fees, return loss, claims or admin notes.

Open owner policy decisions: exact Steadfast OTP wording and whether every prepaid parcel gets one;
whether a booked-but-not-picked-up cancellation is billed; final customer-facing legal wording and
legal review.

## 8. Uploads and Storage

- Images: 5 MB, magic-byte MIME detection, allow JPEG/PNG/WebP/HEIC/HEIF, re-encode to WebP,
  EXIF rotation, long-edge caps (products 2000 px, banners 1920 px, others 1600 px).
- Documents: 10 MB, PDF/JPEG/PNG/WebP, private storage only.
- Storage drivers: local for tests/offline dev, Cloudinary, or S3-compatible. Production
  refuses local storage.
- Cloudinary private documents use authenticated delivery and short-lived signed URLs; public
  assets use public upload delivery.
- S3 public objects are immutable-cached; private objects use short-lived presigned URLs.
- Admin document downloads are proxied: the API fetches the signed/presigned object
  server-side and streams the bytes through the same-origin admin endpoint, so the private
  URL never reaches the browser and cross-origin redirects cannot break the viewer.
- Every upload starts as a PENDING `UploadedAsset`. Entity writes attach assets
  transactionally. The hourly orphan sweep relinks live references and deletes only old
  PENDING assets, skipping private documents and foreign prefixes.

## 9. Security, Caching, Jobs, Realtime

Security:

- Zod validates environment at boot. Production rejects localhost/non-HTTPS origins, weak or
  default secrets, dev mail domains, local storage and missing Cloudinary production config.
- OriginGuard protects state-changing requests; BFF key and bearer paths are handled
  explicitly.
- Tokens are hashed at rest; payout accounts, courier credentials and refresh successors use
  AES-256-GCM. Sensitive comparisons are timing-safe.
- Secret scanning and DB-write guard checking run as lint gates.
- Courier/quote outbound URLs use host allow-lists, private-IP checks and redirects disabled.
- CSP/security headers for the browser app are the frontend’s responsibility; the API sets
  helmet, CORS and cookie protections.

### Secret rotation runbook

Never print, commit, log or screenshot secret values. Preserve the owner’s real bKash number and
mask it in reports. Real runtime values live only in ignored environment files.

Rotation order:

1. Cloudinary API key/secret (the cloud name is public).
2. SMTP credentials, if used.
3. S3/S3-compatible access keys, if used.
4. Database password.
5. `JWT_ACCESS_SECRET`.
6. Admin password, if it was shared outside the password manager.
7. `COURIER_SECRET_ENC_KEY`.
8. `DATA_ENCRYPTION_KEY` last because stored values must be re-encrypted.

Operational notes:

- Cloudinary: rotate key/secret, restart, run `npm run uploads:smoke`, upload one image, then
  revoke the old key.
- SMTP/S3: rotate, restart, verify mail or public/private object access, then revoke the old
  credential.
- Database: rotate the provider password, update every environment, restart, check health and
  migration status. No data rewrite is required.
- `JWT_ACCESS_SECRET` only signs short-lived access tokens; refresh sessions are hashed in the
  database. Rotating access alone lets clients refresh normally. Revoke sessions for a hard reset.
- `COURIER_SECRET_ENC_KEY` encrypts Steadfast credentials/webhook tokens. Keep previous keys in
  `COURIER_SECRET_ENC_PREVIOUS_KEYS`, dry-run the re-encryption script, apply it, verify old
  connections and tests, then remove the previous key. Never store this key with the database
  backup. If lost, courier credentials must be reconnected.
- `DATA_ENCRYPTION_KEY` encrypts payout account numbers and the bounded refresh successor.
  It must be standard base64 for exactly 32 bytes and is validated at startup. Encryption
  always uses the primary key. Optional `DATA_ENCRYPTION_PREVIOUS_KEYS` is a JSON object of
  key ID to base64 32-byte keys for decrypt-only compatibility during rotation. Decryption
  tries the primary key, then explicitly configured previous keys; there is no plaintext
  fallback. Rotate by adding the old key to the previous-key map, restarting and verifying,
  re-encrypting stored values with the primary key, then removing the previous key. A
  successor that cannot be decrypted ends the affected session with `SESSION_EXPIRED`.
- `check-secrets.mjs` runs in lint and scans tracked files only. It is not a substitute for
  rotation or for keeping ignored environment files out of commits.

Caching:

- Settings cache for 30 seconds; category tree 45 seconds; search suggest 45 seconds; product
  filters/random-feed caches; product-view dedupe; database-backed delivery quote cache.
- Caches are per-process. There is no Redis or shared cache, so multi-instance deployments
  must account for inconsistent caches, throttles and realtime tickets.

Background processing:

- Settlement release every five minutes and at bootstrap.
- Payment expiry/SLA every five minutes and at bootstrap.
- Hourly auto-cancel and stuck-order sweeps.
- Hourly upload orphan cleanup.
- Daily auth cleanup.
- COD dues refresh every five minutes.
- Hourly withdrawal deadline notices.
- Hourly refund deadline alerts.
- Courier jobs every 30 seconds, polling enqueue every two minutes, hourly approval alerts.
- Daily courier payout, variance and retention jobs.
- Quote refresh worker every ten seconds.

Realtime:

- Socket.IO namespace `/realtime`.
- One-time ticket via `POST /realtime/ticket`, in-memory hashed ticket store, short ticket TTL,
  maximum connection age and per-user connection cap.
- Server events: notification creation/count/refresh and session revocation.
- Notification `data` carries validated entity ids (for example `orderId`, `shopOrderId`,
  `complaintId`, `productId`) used by clients to build role-specific internal links. New-order
  notifications include the seller's shop-order id; no arbitrary URL is trusted.
- In-memory ticket/connection state is not multi-instance safe.

## 10. Configuration and Operations

- Environment variables are documented in `.env.example` and `.env.test.example`; never commit
  real values.
- Production flow: install full toolchain, build, prune dev dependencies, migrate, start with
  the ESM `tsx` loader.
- Health endpoints perform a database round trip.
- Backup/restore uses `pg_dump`/`pg_restore`, scratch restore verification, migration status
  checks and test-database preflight. Courier backups must be protected separately from the
  courier encryption key.
- Rollout order for the current auth architecture: test migration and tests, production
  backup, production migration, backend, frontend, then verify health/auth/checkout/realtime.
- The current source expects the refresh-successor migration before running against a database
  that lacks it.

## 11. Testing and Safety

- Unit tests: Jest ESM, TypeScript, `*.spec.ts`.
- E2E tests: separate Jest config, forced `.env.test`, mail pinned to logs, migration-status
  global setup, and refusal if the test URL is missing “test” or equals the dev URL.
- Database-write safeguards:
  - Every Prisma-writing script must import the shared guard.
  - Test-only scripts hard-fail outside a `*_test` database.
  - Dev writes require `--allow-dev` and `ALLOW_DEV_DB_WRITE=YES_I_UNDERSTAND`.
  - Production writes require `--production`, `ALLOW_PRODUCTION_DB_WRITE=YES_I_UNDERSTAND`,
    and the approved production Neon host/database.
  - Static lint verifies guarded scripts and package commands.
- Fixture entry point: `scripts/seed-test-fixtures.ts` is the single guarded runner for
  base, browser-demo, delivery, delivery-cache and dashboard fixtures. The fixture modules
  retain every existing scenario, ID, marker, relationship and cleanup path.
- `prisma/seed.ts` is the development baseline seed entry point; it refuses the production
  database. Production uses `prisma/bootstrap-production.ts` via `npm run db:bootstrap`, which
  seeds only the required reference/config rows, the configured admin and the global commission
  rule. `seed-reference.ts`, `seed-thanas.ts` and `seed-target.ts` are internal helpers, not
  separate seed commands.
- `prisma/seed-admin.ts` is an internal helper used by `prisma/seed.ts` and the runtime
  bootstrap policy. Seeding uses the same create-only policy: an existing admin is left
  untouched and a non-admin with the configured email is refused, never promoted. The
  production bootstrap command uses the same `ensureAdminAccount` policy and Argon2id hashing;
  both seed commands remain behind the database write guard.
- Demo seeds (`seed-demo.ts`, `seed-demo-reviews.ts`, review cleanup) are local/test-only and
  refuse the production database even if a dev write override is present. Production deployment
  must never invoke them.

## 12. Current Limitations and Decisions

- In-memory throttling/cache/realtime state limits horizontal scaling.
- No Redis/queue worker; mail and jobs run in-process.
- The auth migration is not applied to the dev database in this workspace.
- Legacy admin payouts and the balanced wallet ledger are separate paths.
- Public delivery quote and checkout delivery can disagree.
- Email verification is not enforced at checkout.
- Review editing has a fixed seven-day window from original creation.
- Full-refund review visibility depends on a single completed item refund proving the full
  `OrderItem.lineTotal`; partial, delivery-only or cumulative attempts do not qualify.
- Legacy shop-order refund rows without `orderItemId` continue to block/hide using their
  existing shop-order meaning; they are never silently assigned to an item.
- Product hard-deletion is not exposed by current application flows, but the schema now retains
  historical reviews with `productId = NULL` if a direct database deletion occurs.
- HEIC/HEIF acceptance depends on the storage pipeline’s decoder.
- Backup automation and production verification are owner-managed.
- No SMS/phone verification; COD risk is not identity verification.
- Messaging and live online payment gateways remain unimplemented.

Related documentation: [api.md](api.md), [progress.md](progress.md).
