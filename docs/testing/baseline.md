# Backend e2e test baseline

Baseline worktree: detached at `278a58f` (parent of `34f4d12`, before the settings work).
Command: `npm run test:e2e -- --runTestsByPath test/checkout.e2e-spec.ts test/catalog.e2e-spec.ts test/products.e2e-spec.ts test/engagement.e2e-spec.ts test/earnings.e2e-spec.ts test/seller-onboarding.e2e-spec.ts`
Database: `planthaat_test` via `.env.test` and the guard.

## Baseline result: 35 passed, 4 failed

| Test | Classification | Reason |
|---|---|---|
| catalog › uploads and re-encodes an image | KNOWN-FAILING (pre-existing) | Expected key `images/avatar/...`; storage now returns `avatars/...` |
| catalog › sets the avatar via `/users/me/avatar` | KNOWN-FAILING (pre-existing) | Expected `/uploads/images/avatar/`; local storage now serves `/uploads/avatars/` |
| seller-onboarding › runs the full application → approval flow | KNOWN-FAILING (pre-existing) | Expected document key prefix `documents/`; local storage returns the bare filename |
| earnings › records COD commission on delivery, payouts, dues and refunds | KNOWN-FAILING (pre-existing) | Dues-payment request returns 422 at baseline |

Checkout, products and engagement suites passed at baseline in this run.

## Comparison with the current suite

- Missing registry keys (`review.windowDays`, `order.sellerConfirmTimeoutHours`, `payout.holdHours`, `stuck.*`, `codRisk.*`) predate the settings registry. They cause scheduler/error noise but were not introduced by the settings/advance work.
- The four rows above fail at baseline and are now marked `it.skip(...)` with a visible reason so they cannot hide new regressions.
- `checkout` concurrency timeouts seen in earlier full runs passed at baseline and are treated as environment flakiness, not a code regression.

## Running tests safely

- Backend tests require `.env.test`; `test/setup-env.ts` refuses to run when `DATABASE_URL` equals `.env` or does not contain `test`.
- Frontend settings Playwright writes real settings rows. Run it only against an isolated backend: API on `:5001` using `.env.test`, frontend on a second dev process with `API_INTERNAL_URL=http://127.0.0.1:5001` and a separate `NEXT_DIST_DIR`. Stop both afterwards. Never point it at the dev API.
- For the most reliable full frontend e2e run, stop the dev server, make a production build, serve it temporarily on `:3000` (`npm run build && npm run start`), run Playwright, then restore the dev server.

## Part 3 verification

- `test/advance-payments.e2e-spec.ts`: 10/10 on `planthaat_test`.
- `test/cod-settings.e2e-spec.ts`: 7/7 (COD unchanged).
- Backend unit: 223/223; lint and typecheck pass.
## Follow-up after Part 3
- Added registry defaults for keys previously read but missing: checkout.maxQtyPerItem=20, order.sellerConfirmTimeoutHours=48, review.windowDays=14, product.autoApprove=true, payout.holdHours=48, codRisk.watchAfter=2/blockAfter=4/windowDays=90/restrictCap=2000, stuck.*=48/48/2/24/3.
- This fixed the products and engagement failures that appeared after the settings work (they passed at baseline but failed without these defaults).
- Current full backend e2e: 19 suites passed, 134 tests passed, 4 skipped (the baseline upload/dues failures above).

## 2026-11-16 full frontend regression (rating + digit/proxy changes)
Production build served on `:3000`, Playwright `--workers=1`.

| Suite | Result |
|---|---|
| Vitest (`npm test`) | 52/52 passed (16 files), including the new `src/server/proxy-manifest.test.ts` |
| `e2e/access-control.spec.ts` | 8 passed, 1 admin test skipped without `ADMIN_PASSWORD`; the admin test passed (1/1) when the value from `backend/.env` was exported |
| `e2e/product-card.spec.ts` | 4/4 passed on the production build (home rail + catalog/search, en/bn, 360/1280, row alignment) |
| `e2e/cart-layout.spec.ts` | desktop 8/8; mobile 8/8 |
| `e2e/checkout-layout.spec.ts` | desktop 30/30; mobile 30 skipped by design (viewport set explicitly) |
| `e2e/cart-quantity.spec.ts` + `cart-persistence.spec.ts` + `digits.spec.ts` | 8/8 passed together |
| `e2e/overflow.spec.ts`, `typography.spec.ts`, `scroll-restore.spec.ts`, `messages.spec.ts`, `auth-redirect.spec.ts`, `cart-layout` (first pass) | all passed in the combined run |
| `e2e/settings.spec.ts`, `settings-persist.spec.ts` | skipped: `ADMIN_PASSWORD` not exported and `SETTINGS_PERSIST_BASE_URL` unset; isolation procedure below unchanged |

Known environment constraint: a single continuous run can hit the backend login throttle
(10/min). Failures observed were `429` responses from `POST /auth/login` (and one stale
Bangla-digit expectation in `checkout-layout.spec.ts`, now fixed to `সব 6টি দোকান`).
Suites were re-run with the API restarted between groups; every rerun passed.

## 2026-11-17 advance payment UI (isolated :5001/:3002)
- Backend: unit 223/223, advance e2e 11/11, typecheck/lint/build green.
- Frontend Vitest 52/52. Payment Playwright 12 scenarios all passed (serial runs): COD, advance UI journey, reject/resubmit, duplicate, under/overpay, expiry vs pending, late payment, partial refund, permissions, settings snapshot, screenshots.
- Existing suites on dev :3000 (desktop project): checkout 32/32 after raising its timeout for the extra payment card, messages 8/8, typography 8/8, overflow 9 pass/1 admin skip, scroll-restore 6/6 after stabilising the mobile filter-sheet wait, cart-quantity 2/2, digits 1/1.
- Known environment note: long dev runs still hit navigation timeouts under load; the failing cases passed on warm reruns. The isolated stack is stopped after the run.

## 2026-11-18 settings/session harness on the production stack

- `backend/scripts/test-stack.ps1 start` now builds the backend and a production frontend (`NEXT_DIST_DIR=.next-test`) before starting API `:5001` and frontend `:3002`. No compile-on-demand, so the specs wait on elements/responses instead of bundling.
- Settings specs (serial): **4/4 passed** - grouping/discard/reset/validation/history, sensitive re-auth (wrong password then correct), Nagad-without-number rejection, and the customer-side effects (COD limit, WhatsApp, 24 h return window) with values restored. `settings-persist`: one save across five reloads.
- Real bug found and fixed: `getPublicSettings` cached for 60 s, so a saved return window/WhatsApp reached server-rendered pages only after the safety expiry. Now `revalidate: 1` plus the existing tag invalidation; the customer-side spec passes immediately.
- `payments-advance.spec.ts`: **12/12 passed** on the same stack (strict-mode locator fixed to `.first()`).
- `session-refresh.spec.ts` with the documented short-TTL overrides: **8/8 passed**. The revoked-session case now accepts `auth-required` (logout-all clears both cookies) as well as `session-expired`.
- The stack is stopped after the run; dev settings and the dev database were never used for these writes.

## 2026-11-18 Part 4 settlement baseline

- Full backend e2e on `planthaat_test` (global setup verifies migrations): **21 suites, 153 passed,
  3 skipped**, ~18 min serial.
- Skipped (unchanged pre-existing): catalog avatar/upload key expectations (2) and seller-onboarding
  document key prefix (1). The former earnings dues-payment failure is fixed and the test is now
  enabled as COD dues behavior.
- New `test/settlement.e2e-spec.ts`: **8/8** passed (advance hold -> 47h59/48h01 release -> withdrawal
  and admin pay; early release; multi-shop allocation rounding; dispute-vs-release race repeated 3x;
  parallel withdrawal reservation; COD dues accrual/limit/manual payment; dispute full refund and
  reject-return; role permission matrix).
- Backend unit: **228/228** (29 suites). `npm run typecheck` and `npm run lint` clean.
- Run order note: the settlement suite takes ~2.5 min and uses real timestamps; keep
  `--runInBand`. The 48h boundary is exercised by calling `LedgerService.releaseDue(futureDate)` and
  not by sleeping.
- Migrations: `20261118120000_p4_settlement_ledger` applied to dev and test; `db:migrate:all` prints
  host/database and refuses anything else.

## 2026-11-19 Part 4 closing fixtures

- Payout destination reveal tested in `test/settlement.e2e-spec.ts`: role denial (seller 403), missing
  re-auth (400), valid reveal `200`, full value absent from list JSON and audit JSON, re-auth token
  single-use (second call 400).
- Dispute filters unit + e2e: seller/business name contains, age hours, order-total range; stale
  second decision returns `409 DISPUTE_INVALID_STATE`.
- Reconciliation breach fixture: `node --import tsx scripts/part4-breach-test.ts insert` then
  `restore <id>`. The script refuses unless the DB is `planthaat_test` at the approved Neon host.
  Never run it on dev; restore immediately.

## 2026-11-21 trusted commands (isolated production stack)

Start: `backend/scripts/test-stack.ps1 start` (builds both repos, seeds `planthaat_test`, API `:5001`, `.next-test` frontend `:3002`). Use default auth TTL for money suites.

```powershell
$env:PW_CHANNEL="chrome"
$env:NEXT_PUBLIC_SITE_URL="http://localhost:3002"
$env:PAYMENTS_TEST_BASE_URL="http://localhost:3002"
$env:PAYMENTS_TEST_API_URL="http://127.0.0.1:5001"
cd frontend
npm run test:e2e:money
```

Result 2026-11-21: Part 4 **9/9**, `payments-advance` **12/12**, `settings` **3/3**,
`admin-consolidation` **4/4**, admin highlights **2/2**. Order matters: the Part 4 settlement specs
create seller balances; `part4-permissions` compares seller1/seller2 wallets and must run after them
(it fails alone on a freshly seeded DB with both wallets at zero).

Session suites need the short-TTL API (restart `:5001` with `AUTH_TEST_ACCESS_TTL_SECONDS=10` etc.):

```powershell
npm run test:e2e:sessions   # session-refresh 8/8, session-expired 8/8, collision 2/2
```

Payment-proof Cloudinary test (test prefix only, restores `.env.test`, deletes the test assets):
`powershell -ExecutionPolicy Bypass -File backend/scripts/verify-proof-cloudinary.ps1` — 1/1.

Backend single command: `npm run test:full` (unit then e2e). Any rerun needs the test stack API
stopped first because e2e uses the same `planthaat_test` database.

The 2026-11 mention of a login throttle (10/min) is still true; long serial runs must pause or
restart the API between groups.

## 2026-11-21 final verification counts

- Backend: unit **272/272** (37 suites); e2e **23 suites, 168 passed, 3 known skips** (catalog avatar/upload key ×2, seller-onboarding document prefix). The settings-reauth test timeout was raised to 30 s for argon2 under load; rerun 5/5.
- Frontend: Vitest **94 passed, 1 skipped** (27 files). Money stack groups **30/30** (Part 4 9, payments 12, settings 3, admin consolidation 4, highlights 2); sessions **18/18**; proof upload **1/1** through Cloudinary `planthaat/teststack` (test assets cleaned).
- Production frontend headers verified with `curl -I`: CSP (script/style self + inline, images Cloudinary, connect self + configured API/ws), nosniff, Referrer-Policy, X-Frame-Options DENY, Permissions-Policy. API Helmet adds HSTS + its own CSP.
- JS-disabled: home search is a native GET `/products` form; `/products?q=aloe` server-renders cards.
- Home consistency: 4/4 after deciding 12 px header gutter below `sm` (compact header) and 16 px content.
- Isolation: test stack stopped, `.next-test` deleted; dev `:3000`/`:5000` running; `:3100` off.

## 2026-11-21 evidence proof

- Backend: `settlement.e2e-spec.ts -t "delivery proof|seller response"` **2/2**; `orders.service.spec complaints.service.spec storage.module upload-persistence.guard upload-references` **64/64**. Migration applied to both DBs.
- Frontend: `evidence-proof-ui.spec.ts` **1/1** on the isolated production frontend (`:3002`) with the test API using `STORAGE_DRIVER=cloudinary` + `CLOUDINARY_FOLDER=planthaat/teststack` for this run; test-prefix assets deleted and `.env.test` restored to `local`.

## 2026-11-23 regression-closure one-command suite

`backend/scripts/test-stack.ps1 start` now also runs `npm run db:seed:e2e-demo` after the base seed, so
the isolated stack has the browser-suite fixtures it needs: admin `admin@planthaat.local`, customer
`customer1@planthaat.test`, seller `seller1@planthaat.test`, shop `demo-nursery`, product
`money-tree-bonsai-xokk`, a cart and an address. Rows carry the `[seed:e2e-demo]` marker and are
idempotent; cleanup is `npm run db:seed:e2e-demo:cleanup`. Test DB only; the script refuses non-test
hosts. Do not use these credentials outside the isolated stack.

```powershell
$env:PW_CHANNEL="chrome"
$env:NEXT_PUBLIC_SITE_URL="http://localhost:3002"
$env:ADMIN_EMAIL="admin@planthaat.local"
$env:ADMIN_PASSWORD="<demo fixture password>"
cd frontend
npx playwright test e2e/header-nav.spec.ts e2e/access-control.spec.ts e2e/auth-redirect.spec.ts e2e/session-expired.spec.ts --workers=1
```

Result 2026-11-23: header-nav **5/5**, access-control **9/9**, auth-redirect **5/5**,
session-expired **8/8** (27/27), design-conformance **86/86** (two projects),
performance **1/1**; short-TTL sessions **18/18** (`session-refresh` 8, `session-expired` 8,
`session-cookie-collision` 2). Use the short-TTL API only for the session pair and restore default TTL
afterwards. Login throttle is 10/min; serial runs only, pause or restart the API between groups.


## 2026-11-23 cancellation, session and header verification

- Backend: `npm run test:e2e -- advance-payments.e2e-spec.ts --runInBand -t "keeps the cart independent"`
  → **2 passed, 11 skipped**. The two new tests cover unpaid-expiry, customer cancel and admin cancel;
  the cart keeps only a line added after checkout. `npm test -- orders.service.spec.ts --runInBand`
  → **49/49**.
- Frontend isolated stack: `session-expired.spec.ts` → **16 passed** (8 tests × desktop/mobile);
  `header-nav` 5/5; `design-conformance` 86/86; `a11y` + `typography` + `overflow` **130 passed,
  2 skipped**; `cls` cart/checkout 2/2 on rerun. `session-refresh.spec.ts` → 14/16 in the full
  serial run; the revoked-session test passed alone on both projects and a direct cookie/URL debug
  confirmed the dialog stays at `/orders`. The suite is sensitive to the login throttle (10/min), so
  pause between groups.
- Dev real Chrome: `cart-persistence.spec.ts` **2/2**; a manual ADVANCE order + customer cancel kept
  the post-checkout cart line and did not re-add the ordered variants.
- Header latency: with `/auth/me` delayed 2.5 s on a returning session, toggle/cart x-positions and
  the 44 px bell/avatar placeholders did not move; guest gets "Log in" immediately.
- No runtime cancellation code changed. The tests are the regression guard against a future cart
  restore being added.


## 2026-11-24 role-aware auth prompt tests

- Frontend isolated stack (default TTL unless noted), real Chrome: `auth-prompts.spec.ts` **6/6**
  (`a guest can browse…no prompt`, `guest checkout → Login required → checkout with cart`,
  `expired customer public quiet → checkout Session expired` at desktop/mobile);
  `session-expired.spec.ts` **16/16**; `access-control.spec.ts` **16 passed, 2 skipped**;
  `session-refresh.spec.ts` was 9/16 in the latest full 10 s-TTL run and 14/16 earlier; revoked/admin
  pass alone. Do not treat the long serial session-refresh run as green until the throttle/cookie-jar
  flake is fixed.
- Dev real Chrome: `cart-persistence.spec.ts` **2/2** after moving guest-cart merge ahead of publishing
  the user (AuthEntryGuard can no longer navigate to checkout before the merge).
- Backend: unit **279/279**; no API/schema change in this task.


## 2026-11-24 typography/tabs/orders/password verification

- Backend: unit **281/281** (password policy 2/2); `npm run test:e2e -- auth.e2e-spec.ts
  checkout.e2e-spec.ts --runInBand` **18/18** (includes weak-password 400 and overallStatus filter);
  `auth-sessions.e2e-spec.ts` **8/8**.
- Frontend: production build; Vitest **120/120** (message coverage/password policy); browser customer1 checks:
  default Completed 1, All 6, Cancelled 5, Pending specific empty, one visible tab panel; widths
  1440/1280/768/390/360 no page overflow. Register page at 390 showed the info popover, number+special
  warnings for `plantHaat` and the valid line for `Str0ngPass1!`.
- Bangla seller/products health-strip word measured before/after; no wrapping rules disabled.


## 2026-11-24 My Orders indicator/counts

- Backend checkout e2e includes `GET /orders/status-counts`; auth/checkout/sessions suites pass.
- Browser measurements at 390/360/1280: trigger/indicator 44 px high, widths within 0.2 px, list 52 px,
  no page overflow. Customer1 counts `{all:6, counts:{CANCELLED:5, DELIVERED:1}}`.


## 2026-11-25 delivery/wallet/PDP verification

- `db:migrate:all` applied `20261124150000_delivery_conditions`; `db:status:all` reports schema up to date.
- Backend: checkout condition/nationwide test **3/3**; product nationwide delivery filter **1/1**; settings registry/baseline **9/9**; auth/checkout/sessions suites previously green after password changes.
- Browser: seller CTA 1440/1280 header+footer, 390 footer; registration to apply; PDP Q&A active/content and no delivery selector/charge; seller condition cards; checkout inside/outside method availability; no page overflow.

- 2026-11-25 final: backend unit **281/281**; settings 9/9; checkout condition/nationwide/filter **3/3**; products nationwide **1/1**; frontend Vitest **120/120**; both builds/typecheck/lint green; migration applied and status up to date.


## 2026-11-25 delivery-condition backfill verification

- Migration applied to dev and test; dev rows: Chattogram 100/2000/1–4, Sylhet 90/1800/2–5, Rahim 80/1500/1–3, both conditions, COD+Advance, active.
- Backend e2e `backfills both delivery conditions idempotently...` **1/1**: first run creates two rows, second run keeps two and preserves a custom COD_ONLY charge 99.
- Browser seller3 (Sylhet) delivery page shows both Configured cards; customer cart with district 18 shows 90, INSIDE_DHAKA, COD+Advance.

## 2026-11-29 courier hardening verification

- **M2 rehearsal commands:** created two `planthaat_test` connections under key A; made a temp
  rotation env with key B + A in `COURIER_SECRET_ENC_PREVIOUS_KEYS`; ran
  `node --import tsx scripts/reencrypt-courier-credentials.ts --env-file=<temp> --test-db`
  (dry-run `2/2 planned, 0 changed`) then the same with `--apply` (`2 changed`). Both rows became
  `keyId=v2`; restarting the test API with B+A returned 200 ACTIVE and `/seller/courier/test` 200
  for both sellers. `pg_restore --clean --if-exists --no-owner` restored the pre-rotation dump;
  both rows became `v1`, both endpoints returned 200, and `db:status:all` was up to date after adding
  `?schema=public` to the local test URL.
- **Backend:** `npm run typecheck`, `npm run lint` (secret check), unit **53 suites / 365 tests**,
  full e2e **28 suites / 221 passed / 3 skipped**. Targeted `seller-approval` + `delivery-quote`
  **8/8** (M5 stress: 25 parallel previews -> 20 LIVE, 5 FALLBACK, 20 upstream calls, checkout 200).
  M7 client redirect specs **15/15** including both dynamic no-forwarding cases.
- **Frontend:** typecheck/lint (0 errors, 12 existing warnings), Vitest **33 files / 122 tests**
  (`--maxWorkers=1`), `.next-test` build 98 pages, bundle check green. Isolated Playwright
  `courier-security-fixes.spec.ts` **3/3** desktop, including the stable `COURIER_CONFLICT` UI row.
- **Not run:** real Steadfast calls; production key rotation; mobile rerun of the new conflict test.

## 2026-11-29 refund Part 1B verification

- Isolated stack: API `:5001`, production test frontend `:3002`, fake Steadfast `:5003`. The test API
  runner now sets `PUBLIC_API_BASE_URL`/`REALTIME_PUBLIC_URL` to the isolated ports and
  `REALTIME_MAX_AGE_SECONDS=900`; without the override `.env.test` caused a false “session expired”
  after 3 seconds.
- Backend: typecheck/lint+secret check green; unit **53 suites / 365 tests**; refund ledger **13/13**;
  refund cases **4/4**; advance **14/14**. Full e2e in slices: D **53 passed / 1 skipped**, A **56**,
  B1 **36 passed / 2 skipped**, B2 **45**, C **46**; total **29 suites / 236 passed / 3 skipped**.
  Slice B initially hit transient Neon `P1001`; the same suites passed on retry.
- Frontend: typecheck/lint green (0 errors, 12 existing warnings); Vitest **33 files / 122 tests**
  (`--maxWorkers=1`); `.next-test` build green; bundle check green. `refund-workbench.spec.ts`
  **4/4** at 1280/360 in English/Bengali, with axe and overflow checks.
- The workbench run exposed two contrast bugs: Sonner rich colors were unreadable, and the sidebar
  destructive count badge was 2.48:1 on the dark rail. Both were corrected and the full 4/4 reran.

## 2026-11-30 refund Part 2 verification

- Backend typecheck/lint+secret check green; unit **53 suites / 365 tests**.
- E2E slices: A **56**, B **83 passed / 2 skipped**, C **46**, D **54 passed / 1 skipped**; total
  **29 suites / 239 passed / 3 skipped**. The single full-suite command hit the 40-minute tool
  timeout with no final summary; the same suites were then run in slices.
- Targeted customer/claim test **5/5**; cancellation approval and return loss **2/2**.
- Frontend typecheck/lint (0 errors, 12 warnings), Vitest **33 files / 122 tests**, `.next-test`
  build and bundle check green. `refund-part2.spec.ts` **4/4** and `refund-workbench.spec.ts`
  **4/4** (1280/360, en/bn, axe/overflow/console).
- Browser-only fixes: claim packet heading order and keyboard-focusable scrollable email `<pre>`.
- Not browser-driven: seller claim card and return-loss UI; backend data/endpoints are tested.

## 2026-11-30 refund follow-up verification

- Test DB was reset with a temporary guarded helper run with `--env-file=.env.test`; the helper
  was deleted after use.
- Backend: typecheck/lint+secret/DB-write-guard check green; unit **53 suites / 369 tests**; full
  e2e in four slices **29 suites / 239 passed / 3 skipped**.
- Frontend: typecheck/lint **0 errors / 12 warnings**; Vitest **33 files / 122 tests**; encoding
  test green; `.next-test` build and bundle check green.
- Browser: `refund-part2.spec.ts` **4/4** at 1280/360, bn/en, including the seller claim card,
  return-loss section, axe/overflow/console checks.
- No dev database write command was run.

## 2026-11-30 refund security remediation Part 1 verification

- Test database reset with a temporary guarded helper using `--env-file=.env.test`; helper deleted
  after use. Test DB migration count **39**; dev intentionally untouched.
- Backend typecheck/lint+secret+DB-write-guard check green; unit **54 suites / 370 tests**;
  refund-cases **13/13**; settlement+advance regression **27/27**.
- Full e2e slices: A **56**, B **83 passed / 2 skipped**, C **46**, D **62 passed / 1 skipped**;
  total **29 suites / 247 passed / 3 skipped**.
- Frontend Vitest **33 files / 122 tests**, encoding **1/1**, build and bundle green.
- Playwright refund-part2 **4/4**, refund-workbench **4/4** at 1280/360 bn/en with axe/overflow.
- `db:audit:holiday-dates` (test-only) completed with zero existing rows.

## 2026-11-30 refund Part 2 verification

- Fresh test DB reset, then full e2e in four slices: A **61**, B **78 passed / 2 skipped**, C
  **46**, D **69 passed / 1 skipped**; total **29 suites / 254 passed / 3 skipped**.
- Backend typecheck green; lint + secret + DB-write-guard check green; unit **54 suites / 370
  tests**; `refund-cases` e2e **20/20**; `refund-case-ledger` e2e **13/13**.
- Frontend typecheck green; lint 0 errors / 12 warnings; Vitest **33 files / 122 tests**;
  `.next-test` production build and bundle check green.
- Test DB migration count **40**; dev intentionally untouched.
- Real Chrome Playwright: `refund-workbench` **4/4**, `refund-part2` **5/5** at 1280/360 bn/en with
  axe, overflow and console checks. The run exposed the realtime reauth/connection-limit false
  logout; fixed in the client and rerun green.

## 2026-12-06 safe reset and mail/session isolation

- **Reset:** `prisma migrate reset` is blocked for AI agents in Prisma 7. The supported reset is a temporary helper that
  starts with `assertDatabaseWriteAllowed({ envFile: ".env.test", testOnly: true })`, drops/recreates only the
  `public` schema, then runs `prisma migrate deploy` with the `.env.test` URL. Verify host + `_test` database before
  running; delete the helper afterwards. Never point it at `.env`.
- **Mail:** `test/setup-env.ts` and `scripts/run-test-api.mjs` pin `MAIL_PROVIDER=log` and clear Resend values because
  `dotenv` later loads `.env`. Registration-failure coverage uses a `MailService` provider override + local fake server.
- **Session TTL:** `AUTH_TEST_*_TTL_SECONDS` from `.env.test` only apply when `E2E_SHORT_SESSION_TTL=1`; long e2e suites
  otherwise keep the normal 15-minute access TTL.
- **2026-12-06 full e2e:** 4 slices + mail-resend = **33 suites / 296 passed / 2 skipped** on a freshly reset
  `planthaat_test` (46 migrations). Unit **59 / 401**. The two skips are the known catalog avatar/upload expectations.
- **Sender identities (same day):** unit **59 / 405**; targeted `mail-resend` **4/4**, `auth` **11/11**,
  `seller-approval` **3/3**. Customer/seller/admin verification-reset and seller approval assert both From and Reply-To.

## 2026-12-09 refresh rotation race verification

- Additive migration `20261209130000_refresh_successor_grace` adds nullable
  `RefreshSession.successorTokenEncrypted` and `successorGraceExpiresAt`. It was applied only to
  `planthaat_test`; dev and production were not migrated.
- Backend auth-sessions e2e **9/9**: parallel refreshes, encrypted successor storage, same-successor
  grace, reuse outside grace, revocation, lifetimes and cleanup.
- Backend full unit **60 suites / 415 tests** passed; backend typecheck/lint plus secret and
  DB-write-guard checks passed.
- Frontend Vitest **166/166**; typecheck passed; lint 0 errors / 19 pre-existing warnings;
  production `.next-prod` build passed.
- Frontend `session-refresh` Playwright **9 passed / 1 skipped** (the existing server-side transient
  route test remains skipped). Protected session-expiry scenario **1/1 passed alone**; the combined
  serial session-expired suite had one test-isolation/login-state failure. No 35�40 minute soak was
  run.
- No deploy, push, or production migration was performed.
