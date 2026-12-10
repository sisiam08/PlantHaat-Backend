# Backend Agent Rules

Scope: this repository only. The workspace root `AGENTS.md` still applies where it does not
conflict with these repo-specific rules.

## Repository

- NestJS 11, ESM, Prisma 7, PostgreSQL.
- Work on the current checked-out branch unless the task explicitly changes it. Check
  `git status`, branch and remotes before editing or committing.
- Never force-push, rewrite history, reset hard, or commit/push/deploy unless explicitly asked.

## Safety

- Never read, print, commit or modify real secrets or `.env*` values.
- Preserve `backups/dev-20261115-060854.dump` and the entire `backups/` directory.
- Do not write to development or production databases without explicit authorization.
- Test-only data changes must use `planthaat_test`, the shared guard and
  `--env-file=.env.test --test-only`.
- Dev writes, if ever authorized, require `--allow-dev` plus
  `ALLOW_DEV_DB_WRITE=YES_I_UNDERSTAND`.
- Never weaken `scripts/check-db-write-guards.mjs` or `scripts/lib/db-write-guard.ts`.
- Do not delete `logs/` while the API is running. Do not delete `dist/` or generated Prisma
  output while needed by a running process.
- Keep `prisma/seed.ts` as the only baseline seed entry point. `seed-thanas.ts` is a helper,
  not a CLI seed command.

## Architecture Rules

- Controllers stay thin; business logic belongs in services.
- Keep Prisma schema and committed migrations authoritative. Migrations are additive; never
  edit an applied migration.
- Preserve API envelopes, error codes, auth roles, seller-approval gates, idempotency,
  money/date conventions and stock/order/payment invariants.
- Keep server-side validation authoritative; do not rely on frontend checks.
- Keep the balanced ledger and wallet flows intact. Do not merge legacy payout paths without
  an explicit task.
- Keep delivery quote behavior, courier webhook verification and COD-risk rules intact.
- Refunds are per order item: one active case and one completed refund per `orderItemId`; never
  implement cumulative partial-refund aggregation or reassign legacy NULL-item records.
- Review policy is fixed: no customer deletion, no submission deadline after delivery, seven-day
  immutable edit deadline from `createdAt`, original `Review.shopId` attribution, and completed
  full-refund reviews hidden from public lists/aggregates without deleting their records.
- Realtime state is in-memory; do not claim multi-instance safety.
- If a task changes API behavior, update `docs/api.md`; if it changes architecture or
  operations, update `docs/system-design.md`; record durable decisions/history in
  `docs/progress.md`.

## Commands

```bash
npm run typecheck
npm run lint
npm test
npm run test:e2e
npm run build
npm run db:status:all
```

Use `npm run db:seed:test-fixtures -- all` only for the guarded test fixture runner.

## Documentation

Canonical files: `docs/api.md`, `docs/system-design.md`, `docs/progress.md`, this file and
`README.md`. Do not create parallel topic docs. Cross-link the frontend repo for client
responsibilities instead of duplicating them.

## Testing and Reporting

- Report only checks that actually ran, with real results.
- For API changes, verify relevant unit, e2e and guard/type/lint checks.
- Do not claim production deployment or database migration status without verification.
