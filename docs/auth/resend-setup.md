# Resend mail setup (owner checklist)

PlantHaat sends transactional email through Resend when `MAIL_PROVIDER=resend`.
Local development and tests default to `MAIL_PROVIDER=log`, which writes the
message (including verification links) to the API log only. Tests never call
the real Resend API.

## Required values

| Variable | Required | Notes |
| --- | --- | --- |
| `MAIL_PROVIDER` | yes | `resend` in production; `log` in development/test. |
| `RESEND_API_KEY` | with Resend | Sending-only API key from Resend. Never commit or log it. |
| `RESEND_API_BASE_URL` | optional | Tests/self-hosted proxy only; defaults to `https://api.resend.com`. |
| `MAIL_FROM` | with Resend | e.g. `PlantHaat <no-reply@your-verified-domain>`. |
| `MAIL_REPLY_TO` | optional | Support/reply address. |
| `RESEND_WEBHOOK_SECRET` | optional | Documented for later delivery/bounce webhooks; not wired yet. |

Production boot fails with a clear validation error when the provider is
`resend` and the API key or from-address is missing, or when the provider is
not `resend`.

## Setup

1. Create a Resend account.
2. Add the sending domain and publish the SPF and DKIM DNS records Resend
   shows; wait until the domain is verified.
3. Create a **sending-only** API key.
4. Set `MAIL_PROVIDER=resend`, `RESEND_API_KEY`, `MAIL_FROM` (on the verified
   domain) and optionally `MAIL_REPLY_TO` in the production environment.
5. Update `APP_URL` so verification/reset links point at the public site.
6. Send a test registration and confirm delivery. Keep the key out of logs.

Resend's shared test sender only delivers to the account owner's own address;
a verified domain is required for real users. Check Resend's current plan
limits before launch. Tracking pixels are not used.

## Failure behaviour

Registration and password-reset requests never fail when mail delivery fails.
Registration returns `verificationEmailSent: false`; the UI keeps the account
and shows the resend action with the existing 60-second cooldown. The resend
endpoint is rate-limited per account (60-second token cooldown) and per IP
(`@Throttle`).
