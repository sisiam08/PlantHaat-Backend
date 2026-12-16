# PlantHaat Backend

NestJS 11 + Prisma 7 + PostgreSQL API for the PlantHaat multi-vendor plant marketplace.

## Documentation

- [API contract](docs/api.md)
- [System design](docs/system-design.md)
- [Development history](docs/progress.md)
- [Repository rules](AGENTS.md)

## Requirements

- Node.js LTS (tested with Node 24)
- PostgreSQL

## Setup

```bash
npm install
cp .env.example .env
npm run db:deploy
npm run db:seed
```

`npm run db:seed` is the development baseline seed. It seeds districts, Steadfast
locations/thanas, categories, settings, the admin account and the global commission rule, and
refuses the production database.

Production bootstrap uses a separate command and never seeds demo data:

```bash
ALLOW_PRODUCTION_DB_WRITE=YES_I_UNDERSTAND npm run db:bootstrap
```

`db:bootstrap` is wrapped by `--production` in `scripts/db-write-guard.mjs`, requires the
approved production Neon host/database, and only creates/keeps the required reference/config
rows, the configured admin (create-only Argon2id policy) and the global commission rule. Demo
seeds (`db:seed:demo`, `db:seed:demo:reviews`, `db:seed:e2e-demo`, test fixtures) are separate
local/test-only commands and refuse the production database.

## Essential Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Build/watch and run the API |
| `npm run build` | Type-check and emit `dist/` |
| `npm start` | Run the built API through `tsx` |
| `npm run typecheck` / `npm run lint` | Type and lint gates |
| `npm test` | Unit tests |
| `npm run test:e2e` | E2E tests against the test database |
| `npm run db:migrate:all` | Apply migrations to configured databases |
| `npm run db:status:all` | Report migration status |
| `npm run db:seed` | Development baseline seed (refuses production) |
| `npm run db:bootstrap` | Production-only reference/admin bootstrap (guarded) |
| `npm run docs:export` | Export OpenAPI |
| `npm run verify:prod` | Verify the production dependency graph |

Demo seeds (`npm run db:seed:demo`, `npm run db:seed:demo:reviews`) are local/test-only and
refuse the production database. Production deployment must never invoke them.

Test fixtures use the isolated test database and the guarded runner:

```bash
npm run db:seed:test-fixtures -- all
```

Fixture modes include `base`, `browser`, `browser-cleanup`, `delivery`, `delivery-cache`,
`dashboard` and `dashboard-cleanup`.

## Environment

All runtime variables are validated with Zod at boot. Use `.env.example` for local setup and
`.env.test.example` for the test database. Never commit real environment files or secrets.

Local uploads are for development/tests only; production must use Cloudinary or S3-compatible
storage.

## API and Realtime

- Base path: `/api/v1`
- Swagger: `/api/docs` when enabled
- Health: `/api/v1/health`, `/api/v1/health/ready`
- Realtime: Socket.IO `/realtime`, ticket-authenticated. See [docs/api.md](docs/api.md).

## Deployment Notes

Build with the full toolchain, apply migrations, run `npm run db:bootstrap` when production
reference/config data or the initial admin is needed (never a demo seed), then run the ESM
output through `tsx`. `db:bootstrap` is idempotent and requires both `--production` in the
guard and `ALLOW_PRODUCTION_DB_WRITE=YES_I_UNDERSTAND`.
The currently documented auth migration `20261209130000_refresh_successor_grace` is additive;
check database status before deploying current source. See [docs/system-design.md](docs/system-design.md)
and [docs/progress.md](docs/progress.md) for rollout status and known limitations.

In production the API creates the configured `ADMIN_EMAIL` account on startup when it is
missing. Existing accounts are never modified, and a non-admin account with that email aborts
startup with an actionable error. `db:bootstrap` is the separate, write-guarded production
command for reference/config data plus the admin account.
