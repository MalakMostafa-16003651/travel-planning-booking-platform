# M2 cloud deployment on Render

The [revised project description](../references/revised-project-description.pdf) requires both apps to work in the cloud for the deployment bonus. Use one Free Render Web Service for both apps. Next.js serves the public HTTPS URL and proxies API requests to NestJS over loopback. The Atlas demo database stores bookings and new airline logo uploads. Re-upload demo logos that exist only on a laptop. [Render free tier](https://render.com/docs/free)

## 1. Prepare the demo database

1. In Atlas, give a dedicated demo user the `readWrite` role on `travel-booking-demo` only. Allow the laptop's current IP for seeding. After creating the Render service, add its **Connect → Outbound** IP ranges to the Atlas access list. [Render and Atlas setup](https://render.com/docs/connect-to-mongodb-atlas) · [Render outbound addresses](https://render.com/docs/outbound-ip-addresses)
2. Run these commands in the candidate's `backend` directory in PowerShell 7. Paste the demo-only Atlas URI when prompted. Keep the generated role logins in `backend/demo/demo-accounts.local.json` private. [Demo seeder](../../backend/demo/README.md)

```powershell
npm.cmd ci
npm.cmd run build
$env:DEMO_MONGODB_URI = Read-Host 'Demo Atlas URI' -MaskInput
try { npm.cmd run seed:demo }
finally { Remove-Item Env:DEMO_MONGODB_URI }
```

## 2. Configure the Free Web Service

In [Render](https://dashboard.render.com/), choose **New → Web Service → Git Provider**. Choose the team repo. If it is missing, install or configure Render's GitHub app for that repository. Use the reviewed candidate branch. The draft can be deployed from `codex/m2-hosted-deployment` before it is merged into `develop`. [Render Web Services](https://render.com/docs/web-services)

| Setting | Value |
| --- | --- |
| Name | `travel-m2-demo` |
| Runtime | Node |
| Root Directory | Leave blank |
| Build Command | `npm --prefix backend ci --include=dev && npm --prefix backend run build && npm --prefix frontend ci --include=dev && npm --prefix frontend run build` |
| Start Command | `node scripts/start-render.mjs` |
| Instance Type | Free |
| Auto-Deploy | Off |

Enter these values under **Environment Variables**. Keep the secrets in Render, Stripe, Atlas and Mailtrap.

| Setting | Value |
| --- | --- |
| `NODE_VERSION` | `24.20.0` |
| `SKIP_INSTALL_DEPS` | `true` so the build command installs dependencies in each app |
| `MONGODB_URI` | URI for the seeded Atlas demo database |
| `JWT_SECRET` | A random secret of at least 32 bytes, unique to this environment |
| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | Publishable test key from the team's Stripe sandbox |
| `STRIPE_SECRET_KEY` | Test secret key from the same sandbox |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Designated Mailtrap sandbox inbox settings. Use port `2525`. Verify delivery from the hosted app. |
| `STRIPE_WEBHOOK_SECRET` | Add the hosted Stripe signing secret in step 3. |
| `EMAIL_VERIFICATION_REQUIRED` | Set to `true` once the hosted verification link works. |
| `FXRATES_API_KEY` | Provider key if evaluating authenticated FXRatesAPI access |

Render supplies the public port and HTTPS URL. The launcher uses that URL for the browser origin and the verification and reset links. After creating the service, add its outbound ranges in Atlas, then deploy the candidate commit. [Render environment variables](https://render.com/docs/environment-variables) · [Mailtrap sandbox settings](https://docs.mailtrap.io/email-sandbox/setup/sandbox-smtp-integration)

## 3. Register the hosted Stripe endpoint

1. In the team's Stripe sandbox, open **Workbench → Webhooks → Create an event destination**. Select **Your account** and **Snapshot** events.
2. Select `payment_intent.succeeded`, `payment_intent.payment_failed`, `charge.refunded` and `refund.updated`.
3. Enter the Render HTTPS URL followed by `/api/payments/webhook`. Next.js forwards the signed request bytes and signature to NestJS, which verifies the signature.
4. Add the destination's signing secret as `STRIPE_WEBHOOK_SECRET` in Render and redeploy the same commit. [Stripe webhook destinations](https://docs.stripe.com/webhooks)

## 4. Verify the hosted app

- Check cold startup and memory in Render. The Free instance spins down after 15 minutes of idle time and can take about a minute to start again. Open the site before the evaluation. [Render free limits](https://render.com/docs/free) · [Compute plans](https://render.com/docs/compute-plans)
- Check sign-in, refresh, sign-out and access boundaries for the four roles. Verify a registration email and a password reset with links to the hosted origin.
- Pay for and cancel a refundable round trip and a refundable two-room hotel stay in Chrome. Check the booking confirmations, ticket PDF, refund amounts and Stripe webhook deliveries.
- Verify the invoice and itinerary download, itinerary links, blog, admin analytics, favorites and a logo upload that survives a service restart.
- Record the public URL, exact commit, scenario and result in [#222](https://github.com/MalakMostafa-16003651/travel-planning-booking-platform/issues/222). Coordinate payment verification with Ismail and Hicham and account/email checks with Arwa.

## Railway trial

Connect the candidate branch from this PR, keep **Root Directory** at the
repository root and use the root Dockerfile. Leave custom build and start
commands blank. Set the Atlas, JWT and Stripe variables from the table
above in the service's **Variables** tab. The Docker image builds both apps
and reads only the publishable Stripe key at build time. The Docker build
context excludes local environment files, uploads and generated demo logins.

Under **Settings → Networking**, generate a public domain. The launcher uses
Railway's public domain for browser origin and email links. Use that URL in
the Stripe steps above. Verify Atlas connectivity and use the HTTPS setup below to test email delivery
from Railway before evaluation.

### Hosted email on Railway

Railway’s trial blocks SMTP. Configure the existing Mailtrap Email Sandbox
over HTTPS using these service variables.

| Name | Value |
| --- | --- |
| MAILTRAP_SANDBOX_TOKEN | Mailtrap API token scoped to the demo sandbox |
| MAILTRAP_SANDBOX_INBOX_ID | Numeric inbox ID from the Mailtrap sandbox URL or API integration tab |
| MAILTRAP_SANDBOX_FROM | Sender email address used in the team test setup |

Add all three together. Deploy and verify one registration email and one
password reset link in Mailtrap. The sandbox captures test messages for review.
Enable EMAIL_VERIFICATION_REQUIRED after verifying the hosted links.

[Mailtrap sandbox](https://docs.mailtrap.io/email-sandbox/overview) ·
[Railway email limits](https://docs.railway.com/networking/outbound-networking#email-delivery)
