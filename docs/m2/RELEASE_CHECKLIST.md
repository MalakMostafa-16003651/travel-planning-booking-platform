# M2 release checklist

The [official workbook](../references/official-requirements.xlsx) defines acceptance.
Section 13.2 of the [revised description](../references/revised-project-description.pdf)
requires the integrated application, working mandatory workflows for all roles,
the final README and setup instructions, the AI prompt log and GitHub contribution
history. The [optimized split](../references/milestone-2-team-split.pdf) assigns the
journey drivers and peer checks. Cloud deployment is optional.

## Fresh checkout and demo setup

1. Record the `develop` commit being rehearsed. Use Node 24 and run `npm ci`
   separately in `backend/` and `frontend/`. Follow the [root README](../../README.md)
   to configure the root `.env` privately and start the API on port 3000. Use
   the team's designated Atlas test database and test accounts.
2. Configure `frontend/.env.local` using the [frontend README](../../frontend/README.md).
   Build and start the frontend on port 3001. Use `localhost` consistently throughout
   the browser session and verify Swagger at <http://localhost:3000/api/docs>.
3. For the payment rehearsal, use the team Stripe sandbox and the
   [four-event webhook listener](PAYMENTS.md#by-hand-with-real-stripe-test-mode).
   The laptop running Nest needs the test secret and signing secret in the root
   `.env` and the test publishable key before the Next.js build. For the email
   checks, configure the designated SMTP inbox and the local verification and
   password-reset URLs. For the itinerary budget check, confirm the converted
   total against provider-backed rates. Configure the server's FXRatesAPI key
   if the provider requires one for that environment.
4. Check that the designated data includes active outbound and matching return
   flights, seats, an available two-room stay and the assigned moderator accounts.
   On 4 December the shared Atlas check found one future flight and no return.
   Ask the assigned airline moderator to create suitable test flights through
   the application in the agreed test dataset. If that dataset is unavailable,
   run the affected journey in a separate demo database with approved fixtures.
   The proposed demo seeder is in [PR #204](https://github.com/MalakMostafa-16003651/travel-planning-booking-platform/pull/204).
   Keep any separate-database evidence labeled with the database used.

## Acceptance evidence

| Owner | Browser journey to record |
| --- | --- |
| Malak and Arwa | Verify all four role landings, protected URLs and wrong-role denial. Follow a temporary password through forced change and fresh login. Check email verification and recovery in the designated inbox. |
| Gamila and Ismail | Run round-trip search through passenger, baggage and seat selection, hold, payment, e-ticket, flight change and cancellation. Check current airline policy persistence, assigned-airline boundaries and the passenger CSV. |
| Lama and Osama | Search for the whole stay, reserve two rooms, pay, cancel and observe refund status. Verify a completed-stay review, the moderator reply boundary and favorites. |
| Kiki | Edit and reorder itinerary days, verify a mixed-currency budget, link confirmed bookings, check public/private cloning and download the PDF. |
| Hicham | Reconcile payment and refund status after signed Stripe events. Check publishing, reporting and itinerary attachment visibility in the blog. |
| Arwa | Create providers and moderators and check suspension, direct moderation, audit, notifications and period/provider analytics. |

Record each result, commit, environment and remaining blocker in
[issue #222](https://github.com/MalakMostafa-16003651/travel-planning-booking-platform/issues/222).
Use agreed disposable data for race, expiry and destructive checks. Keep keys,
temporary passwords and inbox contents containing credentials out of evidence.

On `b9118f6`, Ismail verified a real Stripe sandbox round trip, seat selection,
e-ticket, flight change and refund using local disposable MongoDB seeded from
PR #204. The signed refund events returned HTTP 200 and the run made no shared
Atlas writes. The final shared-data demo and the other external-service checks
need their own evidence. [Ismail's test record](https://github.com/MalakMostafa-16003651/travel-planning-booking-platform/issues/222#issuecomment-7417016093)

## Release

Check that the merged revision passes the team's acceptance, the README setup
works from a fresh checkout, and [AI_PROMPTS.txt](../../AI_PROMPTS.txt) and the
team's contribution records include the final work. Release the accepted revision
through a reviewed PR from `develop` into `main`.
