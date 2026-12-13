# Final evaluation: 13 December 2026

The slot is **Sunday 13 December 2026 at 09:00, Africa/Cairo**. The evaluation
date is `D=2026-12-13`; the platform currency is **EGP**. Use the separate Atlas
database `travel-booking-eval-2026-12-13` and the local application on ports
3200/3201. The existing demo database and demo logins remain intact.

The Railway site remains on `main` revision `9426204` with the demo dataset.
This evaluation branch and its local preparation do not change that deployment.
Declare the bonuses being demonstrated at the start. Claiming the deployment
bonus means running the whole evaluation on the deployed version.

## Current evidence and remaining rehearsal

The completed guarded reset/reseed snapshot reports **74 ready, 7 pending,
0 failed** across 81 seed rows, with **22/22 real Stripe test payments checked**.
The latest generated `readiness.json` is the authority; this snapshot does not
claim that every live role scenario has been rehearsed.

The final EGP production build succeeded with ID
`yn7r2fE4DK1HHTtsfdHdb`, and all **four targeted rendering retests passed**.
The complete blog/rendering retest on that same final build **passed 27/27 in
6.2 minutes**, including the four rendering cases. Completion was on
**2026-12-12 UTC / 2026-12-13 Africa/Cairo**; this is fresh evidence for the
final artifact. The exact-loopback-origin change also passed four unit
regressions. The evaluation safety suite passed 30/30, including the viewer.

Observed live checks now include:

- Real email verification and password recovery passed; the Ethereal Messages
  inbox was opened in the browser.
- An additional genuine F11 payment/refund delivered signed webhook callbacks
  with HTTP 200 and restored flight inventory.
- The FX rehearsal passed provider outage/stale-cache behavior, HTTP 503 when
  no cache exists, exact BSON cache restoration, and genuine provider recovery.
- The read-only evaluation database viewer was opened in the browser and shows
  actual collections/counts without credential fields.

**CFG remains pending: a valid FX key is missing.** The Railway setting was a
placeholder, and the approved check of this repository's existing private
configuration found no valid key. The successful failure/recovery rehearsal
does not replace that required configuration. Keep the key private when supplied.

Final role UI sessions are still being prepared. Refresh the short-lived lock,
inactive session and F5 hold just before their scenarios. Bind the saved source/build/browser evidence to the evaluated commit before
claiming those rows ready. Use the latest report for exact counts.

## Private configuration

Use Node 24 and install the locked dependencies in both `backend/` and
`frontend/` when setting up a fresh checkout. Run `npm.cmd run build` in
`backend/` after backend changes, before running the evaluation commands.

Keep the repository-root `.env.evaluation.local` private. It supplies
`EVAL_MONGODB_URI` for the named evaluation database, `PROTECTED_MONGODB_URI` for
the existing demo/source database, the real sandbox `STRIPE_SECRET_KEY`,
`STRIPE_WEBHOOK_SECRET`, `FXRATES_API_KEY` and the selected mail configuration.
The runner sets EGP before loading Nest and uses the JWT secret stored in its
private evaluation state. Set `EVAL_PORT=3200` and
`EVAL_FRONTEND_ORIGIN=http://localhost:3201` for this laptop.

The private `frontend/.env.local` must contain:

```dotenv
BACKEND_URL=http://localhost:3200
NEXT_PUBLIC_PLATFORM_CURRENCY=EGP
```

Also set the existing **publishable test key** as
`NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` in that private frontend file. Keep secret
Stripe keys, database credentials, mail credentials and the FX key on the
backend. `NEXT_PUBLIC_` values are fixed by `next build`: rebuild the frontend
after changing the currency or publishable key.

For live registration and recovery, configure the designated Mailtrap sandbox
(or agreed SMTP test inbox) in the private backend configuration. Use
`EMAIL_VERIFICATION_URL=http://localhost:3201/verify-email` and
`PASSWORD_RESET_URL=http://localhost:3201/reset-password`.
`eval:serve` enables verification by default; it needs working mail settings.
The bulk seed uses already-verified synthetic accounts and sends no account
verification mail. Rehearse mail with an additional disposable email, keeping
the reserved live registration/moderator addresses unused for the evaluator.

## Prepare and start the application

Run these commands from `backend/`. `plan` needs no environment file and makes no
database or Stripe changes.

```powershell
npm.cmd run eval:plan -- --date 2026-12-13
npm.cmd run eval:seed -- --date 2026-12-13 --env-file ../.env.evaluation.local
npm.cmd run eval:verify -- --date 2026-12-13 --env-file ../.env.evaluation.local
npm.cmd run eval:serve -- --date 2026-12-13 --env-file ../.env.evaluation.local
```

Keep `eval:serve` running. In a second terminal, from `frontend/`, build after any
source/configuration change and start explicitly on **3201**:

```powershell
npm.cmd run build
$env:FRONTEND_ORIGIN = 'http://localhost:3201'
node node_modules/next/dist/bin/next start --hostname localhost --port 3201
```

The API is at <http://localhost:3200>, with Swagger at
<http://localhost:3200/api/docs>. Use these separate frontend processes/origins:

| Role | Origin | Bind host / port |
| --- | --- | --- |
| Traveler | <http://localhost:3201> | `localhost` / `3201` |
| Administrator | <http://127.0.0.1:3203> | `127.0.0.1` / `3203` |
| Airline moderator | <http://127.0.0.2:3204> | `127.0.0.2` / `3204` |
| Hotel moderator | <http://127.0.0.3:3205> | `127.0.0.3` / `3205` |

In a separate `frontend/` terminal for each moderator/admin process, set
`FRONTEND_ORIGIN` to that exact origin before starting Next. For example:

```powershell
$env:FRONTEND_ORIGIN = 'http://127.0.0.1:3203'
node node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port 3203
```

Repeat with the exact airline/hotel origin, host and port from the table.
The write-origin check permits HTTP only on loopback and compares the complete
configured origin; it does not treat different hosts or ports as aliases.
Cookies are scoped to each distinct hostname, which keeps these role sessions
separate. Different ports on one hostname would share cookies. Keep each role
on its assigned URL, and keep the demo browser profile separate. Role UI session
preparation is still in progress. Keep Swagger, the database viewer, the Stripe
test dashboard and the code open.

The seeder preserves the official source identifiers, including city IDs
`cairo` and `luxor`, airport codes `CAI` and `LXR`, and the airports' official
IANA time zones. The Luxor/LXR records were checked against the provided official
dataset; do not substitute invented city or airport IDs.

## Stripe listener and live payment evidence

Use the same Stripe sandbox as the private evaluation secret key. From
`backend/`, use the helper with the installed official Stripe CLI executable:

```powershell
$stripeCli = 'C:\Users\HP\Documents\ChatGPT\software project\tmp\evaluation-tools\stripe-v1.56.3\stripe.exe'
node evaluation/webhook-listener.mjs --date 2026-12-13 --env-file ../.env.evaluation.local --stripe-cli $stripeCli
```

The `evaluation/webhook-listener.mjs` helper reads the sandbox key
privately, forwards `payment_intent.succeeded`, `payment_intent.payment_failed`,
`charge.refunded` and `refund.updated` to
`http://127.0.0.1:3200/api/payments/webhook`, saves the current signing secret in
the private environment file, and redacts secrets in its saved listener log.
The explicit IPv4 address avoids Windows resolving `localhost` to `::1` while
Nest listens on IPv4. Start/restart only the evaluation API after the helper
reports ready, so it loads that signing secret. Leave the listener running.

Actual signed HTTP 200 payment/refund deliveries were observed for the genuine
additional F11 transaction, and inventory was restored. Retain the listener log
and `webhook-payment-rehearsal.json` under the date-specific private directory.
Seed confirmation uses application reconciliation with real Stripe test
PaymentIntents; reconciliation alone does not prove signed webhook delivery.
Show actual sandbox payments/refunds in the signed-in Stripe dashboard.

## Accounts, fixture IDs and protected bookings

The generated private CSV is the authority for accounts and passwords:
`backend/evaluation/.local/travel-booking-eval-2026-12-13/evaluator-accounts.csv`.
The main role/email mapping is:

| Seed ID | Role/use | Email |
| --- | --- | --- |
| A1 | Administrator | `eval.a1@example.com` |
| U1 | Main traveler | `eval.u1@example.com` |
| U2 | Second traveler and fallbacks | `eval.u2@example.com` |
| U3 / U4 | Suspended / temporarily locked traveler | `eval.u3@example.com` / `eval.u4@example.com` |
| U5 | Disposable traveler, no upcoming confirmed bookings | `eval.u5@example.com` |
| U6 / U7 | Suspension / admin password reset scenarios | `eval.u6@example.com` / `eval.u7@example.com` |
| M1 / M2 | Airline moderators for AL1 / AL2 | `eval.m1@example.com` / `eval.m2@example.com` |
| M3 / M4 | Hotel moderators for H1 / H2 | `eval.m3@example.com` / `eval.m4@example.com` |
| M5 | Moderator for deactivation airline AL4 | `eval.m5@example.com` |

The CSV also includes the review authors and reserved live inputs. Passwords,
temporary credentials and session cookies belong only in private local outputs.

**Never cancel U1's FB1 or HB2.** They keep an upcoming Confirmed booking in
place for the account-deactivation rejection scenario. Use U2's FB3 and HB4 as
the prescribed fallbacks; their expected cancellation refunds on D are
**500 EGP** and **450 EGP** respectively. Use U5 for successful self-deactivation.

The private `state.json` maps I1-I7/I3c, P1-P15, bookings, rooms, reports and
other seed IDs to their actual application IDs. I4 contains exactly the five
specified costs totaling **4,500 EGP**; I5 contains **1,000 EGP food + 50 USD
activity**. IMG files, their sizes and expected upload results are in the
generated `media/manifest.json`: JPG, PNG, PDF rejection file, a valid JPEG over
5 MiB, six valid images and an airline logo.

## Refresh just before the slot

From `backend/`, immediately before the slot:

```powershell
npm.cmd run eval:refresh -- --date 2026-12-13 --env-file ../.env.evaluation.local
npm.cmd run eval:verify -- --date 2026-12-13 --env-file ../.env.evaluation.local
```

Refresh prepares U4's **15-minute** lock, S1's U2 session with activity more than
**30 minutes** old, a fresh **10-minute** HOLD-F5 and the provider-backed FX
cache. Keep the prepared inactive-session cookie private and use it only for
that scenario. Refresh again immediately before the F5 hold scenario; running
the script today does not keep these fixtures active tomorrow.

## Restore after a rehearsal

Stop the evaluation frontend/backend before resetting. From `backend/`:

```powershell
npm.cmd run eval:reset -- --date 2026-12-13 --env-file ../.env.evaluation.local
```

Reset verifies the exact evaluation database name and its matching ownership
marker. It refunds remaining sandbox charge amounts and cancels open test
intents, then clears evaluation documents with `deleteMany`, preserving the
collections, indexes, system collections and ownership marker. It rebuilds the
fixtures through new genuine Stripe test payments. The private reset journal
binds each clearing/state transition; resume an interrupted reset with the same
command and matching private state/journal.
A refund cannot be undone by restoring MongoDB fields. If a payment is still
processing, allow it to settle and retry reset. Reopen the generated CSV, sign in
again and refresh the timed fixtures before the next rehearsal. The protected
demo/source database is outside this reset target.

## Rendering and saved build evidence

Guest published-post, author and public-itinerary detail URLs use static/ISR
rendering with a five-minute revalidation interval. An uncached anonymous proxy
read checks every canonical and internal renderer request, including RSC and
prefetch requests. The entire public response determines the cached revision,
so hidden/deleted content, deactivated authors, hidden author-list entries and
an attached itinerary becoming private change or close the served snapshot.
Cached fetches forward no cookies or Authorization. Browser/CDN responses use
`no-store, private`; the server's ISR cache still produces verified `HIT`s.

Cookie-bearing views and query pagination use separate dynamic, uncached views.
Search, private itineraries, bookings and dashboards remain dynamic; blog and
itinerary editors remain client components. A browser boundary checks visibility
again on mount, focus and restored navigation.

Saved private evidence is under `backend/evaluation/.local/evidence/`:

| File | What it proves |
| --- | --- |
| `next-build-evaluated.log` / `.json` | Successful default Next.js 16.4.6 Turbopack EGP build, route output, exit status, base HEAD, tracked diff hash and all frontend source hashes. |
| `rendering-tests.log` / `.json` | Four targeted production rendering/privacy checks passed. |
| `blog-tests.log` / `.json` | Final-build 27/27 blog/rendering regression pass in 6.2 minutes, using disposable MongoDB and Chrome; includes the four rendering cases. |
| `public-cache-headers.json` | Actual server cache `HIT` together with browser/CDN `no-store, private`. |

The final build ID is `yn7r2fE4DK1HHTtsfdHdb`. Its default production build,
separate four-case rendering retest and full 27/27 regression passed. The final
27 cases include those four, so these are not 31 distinct tests. Keep the final
artifact's complete test result and matching source hashes, then record the
evaluated commit. The local candidate does not change the
public Railway demo deployment.

After committing the tested frontend, bind the actual artifacts to that commit
from `backend/`, then run verification again:

```powershell
node evaluation/record-evidence.mjs --date 2026-12-13 --env-file ../.env.evaluation.local
npm.cmd run eval:verify -- --date 2026-12-13 --env-file ../.env.evaluation.local
```

The recorder requires clean committed frontend source and exact matches to every
file hash from the evaluated build. It checks the retained build ID, complete
browser results and actual cache headers before writing private commit-bound
source/rendering proof and the date-specific `evidence.json`. Service flags
come from private configuration, the real listener process/log and recorded UI
observations. Missing inbox/dashboard observations and unobserved HTTP 200
webhook deliveries remain false; configuration alone does not prove delivery.

Keep the generated date-specific `readiness.json`, private `evidence.json` and
service screenshots with the matching revision/environment. Before grading,
finish the remaining live checks and each member's code walkthrough using the
[release checklist](../m2/RELEASE_CHECKLIST.md), current Nest modules/schemas,
README, environment examples, contribution history and AI prompt log.

## Read-only database viewer

From `backend/`, start the local viewer in a separate terminal:

```powershell
npm.cmd run eval:viewer -- --date 2026-12-13 --env-file ../.env.evaluation.local
```

Open [the evaluation database viewer](http://127.0.0.1:3202). It binds only to
`127.0.0.1:3202` and refuses a database without the exact date/name ownership
marker. Select a collection, inspect its document count, and page through up to
25 documents at a time. The optional `_id` filter matches one exact ObjectId
(24 hexadecimal characters) or exact string. Credential fields and binary
payloads are omitted. The viewer has no write actions, scripts, CORS access or
browser caching; it reads the actual evaluation database without changing the
demo. Keep its private process/check logs under the date-specific `.local/`
directory.

## Parallel evaluation proposals

PR #251 proposes public ISR and a final-evaluation seed; PR #252 proposes
evaluation blog and real-Stripe payment rows. Their scopes overlap this
combined preparation. Compare ownership, fixture IDs, target guards, resets and
evidence contracts before integration, and keep one combined runner for the
evaluation database. This review did not merge either proposal or post comments.

The supplied `eval-admin-seed.zip` and `flights-evaluation-seed.zip` were also
read as source data without executing them. Their required rows are already
covered by this runner and its independent checks. Do not run these scripts
alongside the prepared dataset: the flights script expects the older demo
account/target contract, and its reset restores policies rather than the whole
evaluation. Its directly departed F6 cannot acquire a new genuine paid booking;
this runner pays the future booking before moving its synthetic history into
the past. The admin script's report reset requires a subsequent seed call to
restore open reports. Preserve these files as teammate references; use the
single dated `eval:seed` / `eval:reset` contract above for this database.

Reference data is unblocked: the current official reference workbook contains
city ID `luxor` and airport code `LXR`. Both original identifiers are imported,
and REF, H4, F1/F2 and I1 passed the database verification. The older eight-row
local airport CSV is not the complete current reference source.
