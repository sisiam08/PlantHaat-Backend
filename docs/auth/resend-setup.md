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
| `MAIL_FROM_SUPPORT` | yes in production | Customer/general sender: `PlantHaat <support@planthaat.app>`. |
| `MAIL_REPLY_TO_SUPPORT` | yes in production | `support@planthaat.app`. |
| `MAIL_FROM_SELLERS` | yes in production | Seller-related sender: `PlantHaat <sellers@planthaat.app>`. |
| `MAIL_REPLY_TO_SELLERS` | yes in production | `sellers@planthaat.app`. |
| `RESEND_WEBHOOK_SECRET` | optional | Documented for later delivery/bounce webhooks; not wired yet. |

`founder@planthaat.app` is intentionally **not** part of the application
configuration. Both sender addresses use the same verified sending domain, but
their From and Reply-To pairs stay separate per audience.

Production boot fails with a clear validation error when the provider is
`resend`, the API key is missing, either sender identity is missing or uses a
`.local` address, either Reply-To address is missing, or the provider is not
`resend`.

## Setup

1. Create a Resend account.
2. Add the sending domain and publish the SPF and DKIM DNS records Resend
   shows; wait until the domain is verified.
3. Create a **sending-only** API key.
4. Set `MAIL_PROVIDER=resend`, `RESEND_API_KEY`, both sender pairs
   (`MAIL_FROM_SUPPORT`/`MAIL_REPLY_TO_SUPPORT` and
   `MAIL_FROM_SELLERS`/`MAIL_REPLY_TO_SELLERS`) on the verified domain.
5. Update `APP_URL` so verification/reset links point at the public site.
6. Send a customer test registration and a seller test registration and confirm
   both arrive from the expected sender. Keep the key out of logs.

Resend's shared test sender only delivers to the account owner's own address;
a verified domain is required for real users. Check Resend's current plan
limits before launch. Tracking pixels are not used.

## Sender by purpose

| Flow | Sender | Reply-To |
| --- | --- | --- |
| Customer verification / reset | `support@planthaat.app` | `support@planthaat.app` |
| Customer order/payment/refund mail (when added) | `support@planthaat.app` | `support@planthaat.app` |
| Seller verification / onboarding | `sellers@planthaat.app` | `sellers@planthaat.app` |
| Seller approval/rejection and operational mail | `sellers@planthaat.app` | `sellers@planthaat.app` |

## Failure behaviour

Registration and password-reset requests never fail when mail delivery fails.
Registration returns `verificationEmailSent: false`; the UI keeps the account
and shows the resend action with the existing 60-second cooldown. The resend
endpoint is rate-limited per account (60-second token cooldown) and per IP
(`@Throttle`).
