# M2 cloud deployment on Render

The [revised project description](../references/revised-project-description.pdf) requires the complete application to work in the cloud. The deployed version is the one evaluated for the deployment bonus. Keep the hosted evaluation separate from local rehearsals and record its URL, commit and test results in [#222](https://github.com/MalakMostafa-16003651/travel-planning-booking-platform/issues/222).

## 1. Prepare the candidate and demo database

1. In [Render](https://dashboard.render.com/), sign in with GitHub and grant access to the team repository. Plan for a paid private service with a persistent disk for the API. Keep both services in the same workspace and region. [Render private networking](https://render.com/docs/private-network) · [Persistent disks](https://render.com/docs/disks)
2. Finish the agreed PR reviews. Record the intended host and reviewed `develop` commit in [#207](https://github.com/MalakMostafa-16003651/travel-planning-booking-platform/issues/207). Use that same commit for both services.
3. In MongoDB Atlas, open **Database Access → Add New Database User**. Give a dedicated demo user the `readWrite` role on `travel-booking-demo` only. Under **Network Access**, allow the laptop's current IP for seeding and the API service's outbound CIDRs once Render shows them. The backend's **Connect → Outbound** tab lists those ranges. [Render and Atlas setup](https://render.com/docs/connect-to-mongodb-atlas) · [Render outbound addresses](https://render.com/docs/outbound-ip-addresses)
4. From a local checkout of the candidate, open a PowerShell 7 terminal in `backend`. Paste the demo-only Atlas URI when asked. The script seeds reference data, round-trip options, hotels with multiple rooms, and role accounts. Read the generated logins privately from `backend/demo/demo-accounts.local.json`. [Demo seeder](../../backend/demo/README.md)

```powershell
npm.cmd ci
npm.cmd run build
$env:DEMO_MONGODB_URI = Read-Host 'Demo Atlas URI' -MaskInput
try { npm.cmd run seed:demo }
finally { Remove-Item Env:DEMO_MONGODB_URI }
```

## 2. Create the private API

In Render choose **New → Private Service** and connect the repository. Use the following values.

| Setting | Value |
| --- | --- |
| Name | `travel-m2-api` |
| Branch | `develop` |
| Runtime | Node |
| Root Directory | `backend` |
| Build Command | `npm ci --include=dev && npm run build` |
| Start Command | `npm run start:prod` |
| Disk mount path | `/opt/render/project/src/backend/uploads` |

The disk preserves airline logo files. Re-upload demo logos through the app if needed. In **Environment**, configure the following. Put secrets into the dashboard fields and share only setting names with the team.

| Setting | Value |
| --- | --- |
| `NODE_VERSION` | `24.20.0` |
| `PORT` | `10000` |
| `MONGODB_URI` | Atlas URI for the seeded `travel-booking-demo` database |
| `JWT_SECRET` | A random secret of at least 32 bytes, unique to this environment |
| `STRIPE_SECRET_KEY` | Test secret key from the team's Stripe sandbox |
| `STRIPE_WEBHOOK_SECRET` | Signing secret from the hosted Stripe endpoint, added in step 4 |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | The designated Mailtrap inbox settings. Its sandbox SMTP port can be `2525`. |
| `EMAIL_VERIFICATION_URL`, `PASSWORD_RESET_URL` | The public frontend's HTTPS origin with `/verify-email` and `/reset-password`, respectively |
| `EMAIL_VERIFICATION_REQUIRED` | Set to `true` after the verification link works on the public site. Verify the booking test traveler before rehearsing checkout. |
| `FXRATES_API_KEY` | Provider key if the evaluation uses authenticated FXRatesAPI access |

Add Render's outbound CIDRs to Atlas. Check the API deploy log for a successful startup, then copy **Connect → Internal**. [Render monorepo settings](https://render.com/docs/monorepo-support) · [Mailtrap inbox settings](https://docs.mailtrap.io/email-sandbox/setup/sandbox-smtp-integration)

## 3. Create the public Next.js app

In the same Render workspace and region, choose **New → Web Service** and connect the same repository.

| Setting | Value |
| --- | --- |
| Name | `travel-m2-web` |
| Branch | `develop` |
| Runtime | Node |
| Root Directory | `frontend` |
| Build Command | `npm ci --include=dev && npm run build` |
| Start Command | `npx next start --hostname 0.0.0.0 --port "$PORT"` |
| `NODE_VERSION` | `24.20.0` |
| `BACKEND_URL` | The API's internal origin, for example `http://travel-m2-api:10000` |
| `FRONTEND_ORIGIN` | The public HTTPS origin assigned by Render, without a path. Set it after Render supplies the URL and redeploy. |
| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | The publishable test key from the same Stripe sandbox. Set it before the build. |

Use the Render-provided HTTPS URL for the browser and email links. Sign in there to check that the browser's same-origin `/api` requests and Secure cookies work. Pin both services from **Manual Deploy → Deploy a specific commit** when ready for acceptance. [Render Next.js hosting](https://render.com/docs/deploy-nextjs-app) · [Pin a Render deploy](https://render.com/docs/deploys#deploying-a-specific-commit)

## 4. Register the hosted Stripe endpoint

1. In the team's Stripe **sandbox**, open **Workbench → Webhooks → Create an event destination**. Select **Your account** and **Snapshot** events.
2. Select `payment_intent.succeeded`, `payment_intent.payment_failed`, `charge.refunded` and `refund.updated`.
3. Enter `https://<public-app>/api/payments/webhook` as the webhook endpoint. The dedicated Next.js POST route preserves Stripe's raw request bytes and `Stripe-Signature` header on the way to private NestJS. NestJS verifies the signature. The ordinary browser API proxy continues to enforce same-origin writes.
4. Reveal that endpoint's signing secret in Stripe and set `STRIPE_WEBHOOK_SECRET` on the **private API**. Deploy the pinned API commit with the new settings. The hosted application receives webhook deliveries directly from Stripe's registered destination. [Stripe webhook destinations](https://docs.stripe.com/webhooks)

## 5. Rehearse on the deployed URL

- Check sign-in, refresh, sign-out and access boundaries for traveler, airline moderator, hotel moderator and admin. Exercise registration verification and password reset using the Mailtrap inbox.
- Use visible Chrome to search, hold and pay for a refundable round trip and a refundable two-room hotel stay with Stripe's test card. Verify confirmation, the flight ticket PDF, and cancellation with the quoted refunds. In Stripe, match the four success/refund webhook deliveries to HTTP 200 responses.
- Check itinerary links and PDF, blog, admin analytics and favorites. Upload an airline logo and verify it still displays after a service restart.
- Post the public HTTPS URL, exact commit, role used, scenario and result in [#222](https://github.com/MalakMostafa-16003651/travel-planning-booking-platform/issues/222). Ismail and Hicham can verify the hosted payments. Arwa can pair on accounts, admin and email.
