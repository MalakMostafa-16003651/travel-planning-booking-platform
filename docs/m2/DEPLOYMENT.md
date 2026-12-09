# M2 cloud deployment on Railway

The team's hosted demo runs on Railway:
<https://travel-planning-booking-platform-production.up.railway.app>

The [revised project description](../references/revised-project-description.pdf) requires both apps to work in the cloud for the deployment bonus. One Railway service runs both apps from the root `Dockerfile`. Next.js serves the public HTTPS URL and proxies API requests to NestJS over loopback (`scripts/start-render.mjs`). The Atlas demo database stores bookings and new airline logo uploads. Re-upload demo logos that exist only on a laptop. Render is described at the end as an alternative host.

## 1. Prepare the demo database

1. In Atlas, give a dedicated demo user the `readWrite` role on `travel-booking-demo` only. Allow the laptop's current IP for seeding, and allow the hosting service to reach the cluster.
2. Run these commands in the candidate's `backend` directory in PowerShell 7. Paste the demo-only Atlas URI when prompted. Keep the generated role logins in `backend/demo/demo-accounts.local.json` private. [Demo seeder](../../backend/demo/README.md)

```powershell
npm.cmd ci
npm.cmd run build
$env:DEMO_MONGODB_URI = Read-Host 'Demo Atlas URI' -MaskInput
try { npm.cmd run seed:demo }
finally { Remove-Item Env:DEMO_MONGODB_URI }
```

## 2. Configure the Railway service

In [Railway](https://railway.com/), create a service from the team repository. Keep one service only.

| Setting | Value |
| --- | --- |
| Source | The team repository. Branch `develop` during integration, `main` after the release merge. |
| Root Directory | Leave blank (repository root) |
| Builder | Dockerfile (the root `Dockerfile`). Leave custom build and start commands blank. |
| Wait for CI | Off |
| Healthcheck Path | `/`, timeout `120` seconds |
| Networking | **Settings → Networking → Generate Domain** for the public HTTPS URL |

The image builds both apps. Only the Stripe publishable key is read at build time. The Docker
build context excludes local environment files, uploads and generated demo logins.

Enter these values under the service's **Variables** tab. Keep the secrets in Railway, Stripe, Atlas and Mailtrap only.

| Name | Value |
| --- | --- |
| `MONGODB_URI` | URI for the seeded Atlas demo database |
| `JWT_SECRET` | A random secret of at least 32 bytes, unique to this environment |
| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | Publishable test key from the team's Stripe sandbox |
| `STRIPE_SECRET_KEY` | Test secret key from the same sandbox |
| `STRIPE_WEBHOOK_SECRET` | The hosted signing secret from step 3 |
| `MAILTRAP_SANDBOX_TOKEN`, `MAILTRAP_SANDBOX_INBOX_ID`, `MAILTRAP_SANDBOX_FROM` | Mailtrap sandbox over HTTPS (see below) |
| `EMAIL_VERIFICATION_REQUIRED` | `true` once the hosted verification link works |
| `FXRATES_API_KEY` | Provider key if evaluating authenticated FXRatesAPI access |

`PORT` and `FRONTEND_ORIGIN` are not needed. Railway supplies the port, and the launcher builds the
browser origin and the verification and reset links from `RAILWAY_PUBLIC_DOMAIN`.

Every variable must be on the service that has the public domain. A variable added to a different
service in the same project is not visible to it, and the app stops with "MONGODB_URI not set".

### Hosted email on Railway

Railway's trial blocks SMTP. Configure the existing Mailtrap Email Sandbox over HTTPS with the
three `MAILTRAP_SANDBOX_*` variables above:

| Name | Value |
| --- | --- |
| `MAILTRAP_SANDBOX_TOKEN` | Mailtrap API token scoped to the demo sandbox |
| `MAILTRAP_SANDBOX_INBOX_ID` | Numeric inbox ID from the Mailtrap sandbox URL or API integration tab |
| `MAILTRAP_SANDBOX_FROM` | Sender email address used in the team test setup |

Add all three together. Deploy and verify one registration email and one password reset link in
Mailtrap. Enable `EMAIL_VERIFICATION_REQUIRED` after verifying the hosted links.
[Mailtrap sandbox](https://docs.mailtrap.io/email-sandbox/overview) ·
[Railway email limits](https://docs.railway.com/networking/outbound-networking#email-delivery)

## 3. Register the hosted Stripe endpoint

1. In the team's Stripe sandbox, open **Workbench → Webhooks → Create an event destination**. Select **Your account** and **Snapshot** events.
2. Select `payment_intent.succeeded`, `payment_intent.payment_failed`, `charge.refunded` and `refund.updated`.
3. Enter the public HTTPS URL followed by `/api/payments/webhook`. Next.js forwards the signed request bytes and signature to NestJS, which verifies the signature.
4. Add the destination's signing secret as `STRIPE_WEBHOOK_SECRET` in the service variables and redeploy the same commit. [Stripe webhook destinations](https://docs.stripe.com/webhooks)

## 4. Verify the hosted app

- Check that the latest deployment is **Active** in Railway and that the trial or plan has not expired before the evaluation. Open the site before the evaluation.
- Check sign-in, refresh, sign-out and access boundaries for the four roles. Verify a registration email and a password reset with links to the hosted origin.
- Pay for and cancel a refundable round trip and a refundable two-room hotel stay in Chrome. Check the booking confirmations, ticket PDF, refund amounts and Stripe webhook deliveries.
- Verify the invoice and itinerary download, itinerary links, blog, admin analytics, favorites and a logo upload that survives a service restart.
- Record the public URL, exact commit, scenario and result in [#222](https://github.com/MalakMostafa-16003651/travel-planning-booking-platform/issues/222). Coordinate payment verification with Ismail and Hicham and account/email checks with Arwa.

## Alternative: Render

The same launcher also runs on one Free Render Web Service. It reads `RENDER_EXTERNAL_URL` instead
of the Railway domain. Use Root Directory blank, Runtime Node and these commands, with the variables
from step 2 plus `NODE_VERSION=24.20.0` and `SKIP_INSTALL_DEPS=true`. The earlier Render setup sent
email with the `SMTP_*` variables from `.env.example` and Mailtrap port `2525`; the Mailtrap API
variables also work there. Add the
service's outbound IP ranges to the Atlas access list. The free instance spins down after 15 minutes
of idle time. [Render free tier](https://render.com/docs/free) ·
[Render and Atlas setup](https://render.com/docs/connect-to-mongodb-atlas)

| Setting | Value |
| --- | --- |
| Build Command | `npm --prefix backend ci --include=dev && npm --prefix backend run build && npm --prefix frontend ci --include=dev && npm --prefix frontend run build` |
| Start Command | `node scripts/start-render.mjs` |
