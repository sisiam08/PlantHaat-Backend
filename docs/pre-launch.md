# Pre-launch readiness (2026-11-21)

This is the operational checklist for taking PlantHaat live. It is code/docs only where marked; the
owner actions are at the end.

## 1. Environment reference

Backend (production values required; the API refuses to boot when they are dev-looking):

| Key | Rule |
|---|---|
| `NODE_ENV` | `production` |
| `PORT` | `5000` behind the proxy |
| `DATABASE_URL` | production Postgres; apply additive migrations through the owner-backed production procedure. `npm run db:migrate:all` is for dev + `planthaat_test` only. |
| `APP_URL` | public `https://` URL, not localhost/.local |
| `API_URL` | public `https://` URL |
| `CORS_ORIGINS` | comma-separated public `https://` origins (no localhost) |
| `BFF_SHARED_SECRET` | ≥32 chars, server-only |
| `JWT_ACCESS_SECRET` | ≥32 chars, not `change-me`/`secret`/`test` |
| `DATA_ENCRYPTION_KEY` | base64 decoding to exactly 32 bytes, not a default; encrypts PII and refresh successors |
| `COURIER_SECRET_ENC_KEY` | base64 for exactly 32 bytes; previous keys via `COURIER_SECRET_ENC_PREVIOUS_KEYS` for rotation |
| `STEADFAST_BASE_URL` / `STEADFAST_QUOTE_URL` | public `https://`; host must be in `STEADFAST_ALLOWED_HOSTS` |
| `STEADFAST_ALLOWED_HOSTS` | explicit outbound host allowlist (`portal.packzy.com`, `steadfast.com.bd`) |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | real address, password ≥12, not `TestAdmin123!` etc. |
| `STORAGE_DRIVER` | `cloudinary` (or `s3`), never `local` |
| `CLOUDINARY_FOLDER` | includes a `/prod` segment |
| `MAIL_TRANSPORT` | `smtp` for real delivery; `log` only for staging |
| `MAIL_FROM_SUPPORT` | real domain, not `*.local`; `PlantHaat <support@planthaat.app>` |
| `MAIL_FROM_SELLERS` | real domain, not `*.local`; `PlantHaat <sellers@planthaat.app>` |
| `MAIL_REPLY_TO_SUPPORT` | `support@planthaat.app` |
| `MAIL_REPLY_TO_SELLERS` | `sellers@planthaat.app` |

Frontend (build/runtime): `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_REALTIME_URL`, `API_INTERNAL_URL`,
`BFF_SHARED_SECRET`, optional `SITE_ORIGINS_EXTRA`; `NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME`.

Production settings baseline: `backend/scripts/prod-settings-baseline.ts` (dry-run default; requires
`PROD_API_URL`, `PROD_ORIGIN`, admin credentials; `--apply` writes). It turns Advance/providers OFF,
empties both numbers and keeps COD ON. Run it before traffic; never copy the dev bKash number.

## 2. Health, logging, errors

- Liveness: `GET /api/v1/health` (DB round-trip). Readiness: `GET /api/v1/health/ready`.
- Logs: Nest logger + gateway `Server-Timing`; secrets/numbers are never logged. Use the platform
  log drain. Error hook: add a `MailService`-style adapter or a `logger.error` collector externally;
  no new dependency is included.
- Rate limits: the default throttler storage is in-memory and per process. Before running more than
  one API instance, configure a shared throttler store; otherwise effective limits and courier
  cooldowns are not global. The per-shop courier failed-auth cooldown is stored in the database.
- Scheduled jobs: settlement release every 5 min; payment expiry/SLA every 5 min; order auto-cancel
  hourly; upload orphan sweep hourly (dry-run configurable); session cleanup daily 03:00 + startup
  catch-up. Each job is idempotent and safe after downtime; check the logs after the first boot.

## 3. Database backup/restore (rehearse on `planthaat_test`)

1. `pg_dump --format=custom --no-owner "$DATABASE_URL" > planthaat-$(date).dump`
2. Restore into a scratch test DB: `pg_restore --clean --if-exists --no-owner -d "$TEST_URL" planthaat-*.dump`
3. Ensure `TEST_URL` includes `?schema=public` (or set `search_path=public` on the role/session).
   Without it, Prisma Migrate cannot see the restored `_prisma_migrations` table even though the
   application tables are present.
4. Run `npm run db:status:all` and the backend e2e preflight against the restored DB.
5. Keep `*.dump` and `backups/` out of git; store encrypted off-machine. The owner currently manages
   his data; no backup verification is automated.

Rehearsed 2026-11-29 on `planthaat_test`: a pre-rotation custom dump restored under `pg_restore`
exit 0, both test courier connections read under the old key and their seller test endpoint returned
200. The rehearsal exposed the missing `schema=public` query in the local `.env.test`; after adding
it, `db:status:all` reported both databases up to date. The unencrypted temporary dump was deleted
after the restore.

### Courier backup/restore (required before launch)

Courier dumps contain encrypted Steadfast API keys, webhook tokens, webhook payloads and customer
delivery details. The dump must be encrypted off-machine and the `COURIER_SECRET_ENC_KEY` must be
stored separately from it, never in the same bucket or backup set.

1. Take an encrypted backup; record only its location and hash, never its contents.
2. Restore into a scratch test DB with the matching courier key available.
3. Boot the API, read one seller courier connection, and confirm the masked key/webhook token loads.
4. Run `npm run db:status:all` and the courier e2e preflight.
5. Delete the scratch restore and verify retention cleanup removes old webhook/attempt rows.

Migration/rollback: every migration is additive; do not drop data. Run `db:migrate:all` for dev +
`planthaat_test`, then use the owner-backed production migration procedure; verify production
migration state through that procedure. `db:status:all` reports the dev/test databases; cookie rename rollback logs users in once (old code ignores
`ph_web_*`); do not delete cookies server-side.

## 4. Email/SMS and notifications

- Verification, password reset: `MailService` (`log` in dev, SMTP when configured).
- There is no SMS provider; phone verification is not implemented. Order/payment/status events use
  the in-app bell and realtime socket; no external SMS/email order notification is sent.
- Documented templates: `mail.templates.ts`; review the sender/domain and SPF/DKIM before launch.

## 5. Public metadata/legal

- `robots.ts`, `sitemap.ts`, home/product/shop OG images exist; metadata is localized.
- Policy pages (`/policies/terms|privacy|refund-cancellation|delivery`) now show a visible
  “DRAFT POLICY - REVIEW WITH A LAWYER BEFORE LAUNCH” note. The refund text describes the
  setting-driven return window; no legal claim is invented.

## 6. Payment operations runbook

- Advance: buyer sends the exact total to the snapshotted bKash/Nagad number and submits TrxID +
  sender number (+ proof). Admin → Payments to verify: enter the received amount; only exact amount
  marks PAID, underpaid stays payable, overpaid creates a refund. Reject with a reason for resubmit.
- Refunds: Admin → Advance refunds; send money manually, record the TrxID; the ledger is append-only.
- Payouts/withdrawals: seller requests reserve the amount; admin → Withdrawals re-auth reveals the
  destination; reject returns the reserve with a reason; destination cooldown applies.
- Disputes: Admin → Complaints; decision `RESOLVED_REFUND`/`RESOLVED_REPLACEMENT`/`REJECTED`; refunds
  follow the refund queue and ledger.
- Reconciliation: Admin → Reconciliation shows the balanced state; a non-zero difference is an
  incident—freeze payouts and inspect the ledger, do not “adjust” without a ledger entry.
- COD: buyer pays the courier; seller confirms delivery; commission dues accrue; withdrawals block
  above the configured dues limit.

## 7. Realtime/CSP

- Realtime socket uses a short-lived ticket (`/realtime/ticket`) and the public URL
  `NEXT_PUBLIC_REALTIME_URL`; the production CSP `connect-src` must include that origin (http + ws).
- Next headers include CSP (production only), X-Content-Type-Options, Referrer-Policy, X-Frame-Options,
  Permissions-Policy. Verify with `curl -I` on the production frontend, not only the code.

## OWNER ACTIONS

0. Cloudinary key rotation: **done** 2026-11-21; `npm run uploads:smoke` passed (public 200, private unsigned 404, signed 200, deleted 404).
2. Supply real photos (11 categories, product 4:5, banners desktop 1920x640 / mobile 960x640) via
   admin/Cloudinary; the placeholders are byte-identical.
3. Decide the merge (see `MERGE-PLAN.md`); nothing is pushed to `main`.
4. Legal review of the four policy pages; replace the draft notice.
5. Provide the production domain/accounts, SMTP credentials, and decide whether to enable Advance
   with a real receiving number after the isolated smoke run.

## 2026-12-09 auth refresh deployment addendum

- Migration `20261209130000_refresh_successor_grace` is additive and currently applied only to
  `planthaat_test`. It is **not** applied to development or production. Apply it before deploying
  the backend commit `08c68ee`; the previous backend ignores the nullable columns, so migration-first
  is safe.
- The new refresh architecture is backend-authoritative and concurrency-safe (encrypted successor
  with bounded grace). It is **not deployed or pushed**. The production backend still runs the prior
  release; the frontend fixes (`feb4cc6`) are also local only.
- Rollout order: isolated test DB migration + tests ? production backup ? production migration ?
  backend deploy ? frontend deploy ? verify health, auth refresh, checkout and realtime. Do not mark
  the new migration or architecture production-active before those steps.
- Rollback: the new columns can be left in place; reverting the backend makes them unused. Reverting
  the frontend alone leaves the old token behavior, so roll back both sides together if needed.
