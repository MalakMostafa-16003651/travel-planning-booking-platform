# Final-evaluation seed

`seed-evaluation.mjs` builds every row of the **Seed List** in the evaluation preparation guide for an
evaluation date **D**, and re-creates the rows that expire right before the slot.

| Command (from `backend/`, after `npm run build`) | What it does |
| --- | --- |
| `npm run seed:eval -- --date 2026-12-14` | Seeds an empty database (refuses if the evaluation accounts already exist) |
| `npm run seed:eval:reset -- --date 2026-12-14 --confirm <database>` | Deletes **every record** in that database except the reference data (countries, cities, attractions, airports, currencies), then seeds again. Use after the evaluation, or to start over |
| `npm run seed:eval:reapply -- --date 2026-12-14` | **Right before the slot**: U4's 15-minute login lock, HOLD-F5 (10-minute hold), S1 (U2 session idle > 30 min) |
| `npm run seed:eval:reapply -- --date 2026-12-14 --only HOLD-F5` | Just one row again (also `U4`, `S1`, comma-separated). Run `--only HOLD-F5` right before FLT-S08 if more than 10 minutes passed |
| `npm run seed:eval:reapply -- --date 2026-12-14 --stale-fx` | Also makes the cached rates "yesterday's", for the FX failure test (FXF) |
| `npm run seed:eval:verify -- --date 2026-12-14` | Read-only: checks every row and prints OK / FAIL |

On Windows use `npm.cmd`. `--fake-stripe` is for dry runs only (fake PaymentIntent ids); `verify` fails on them.

## Before you run it

- **Database.** It uses `MONGODB_URI` from the root `.env`, or `EVAL_MONGODB_URI` if set. Use a dedicated
  evaluation database (for example `travel-booking-eval`) and point the app at the same one: `reset` empties it.
- **Stripe.** `STRIPE_SECRET_KEY` must be a test key (`sk_test_…`). Every Confirmed booking is a real Stripe test
  PaymentIntent paid with the test Visa card, and FB2/HB6 are real refunds, so they show in the Stripe dashboard.
  Keep `stripe listen` running during the evaluation as usual; it is not needed for the seed.
- **Password.** Set `EVAL_PASSWORD` to give every seeded account the same password, or a random one is made.
  Either way it is saved to `evaluation/accounts.local.json` (git-ignored) and never printed. Share it privately.
- **JWT secret.** Use the same `.env` as the running app, so the S1 session cookie is valid there.

## Outputs (all git-ignored)

- `accounts.local.json`: the password and every account (A1, U1–U7, M1–M6, X1–X10) with its email and id.
- `seed-output.local.json`: every id (flights, rooms, bookings with booking references, posts, reports …) and the
  notes for the TA: F7 local and UTC times, the EMPTY route, the U4 lock time, the HOLD-F5 hold, S1, BON-CHG, and
  ready-to-use unused emails and provider details for the rows created live (NEW-MOD, ACC-S01 registration, AL3, H3).
- `s1-session.local.txt`: the S1 cookies to paste into the browser for ACC-S06.
- `test-files/`: valid.jpg, valid.png, doc.pdf, big.jpg (> 5 MB), image-1..6.png, airline-logo.png (row IMG).

## What is seeded

Accounts use `@eval.example.com` emails (`u1.mariam@…`, `m1.airline@…`; see `accounts.local.json`).
X1–X10 are extra travelers for the eleven H1 reviews and the Luxor search set.

- **Airlines**: AL1 Nile Wings `NW` (M1; logo; tiers 7d 100% / 3d 50% / 1d 20%; extra bag 200, max 2),
  AL2 Sahara Sky `SS` (M2), AL4 Oasis Jet `OJ` (M5).
- **Flights**: F1 NW101 CAI→LXR D+5, F2 NW102 LXR→CAI D+9 (Economy 1,000 with 1 bag 23 kg, Business 2,000),
  F3 NW301 CAI→DXB D+12 with exactly 1 Economy seat, F4 NW401 CAI→LHR D+5 (FB1 U1, FB3 U2; its time was changed
  once, which sends the schedule-change notification), F5 NW501 CAI→CDG D+14 (FB5 U2), F6 NW601 CAI→RUH departed
  (FB6 U1, past), F7 NW701 CAI→HND (Cairo → Tokyo time zones), F8 SS801 DXB→CAI, F9 OJ901 CAI→FRA (FB4 U6),
  F10 SS100 DXB→CAI D+5, F11 SS101 CAI→DXB D+8. FB2 is U1's cancelled and refunded booking; FB7 is U2's expired hold.
  HOLD-F5 belongs to X10, an extra traveler no scenario touches (U7's password is reset live in ADM-S02).
  **BON-CHG** (only if FLT-27 is claimed): U1's booking CHG1 on F4 can be changed to NW402 CAI→LHR D+6 (Economy 1,200:
  pay 200 through Stripe) or NW403 CAI→LHR D+7 (Economy 800: refund 200). FB1 and FB3 are not used for it.
  EMPTY: there are no flights LHR→JFK.
- **Hotels**: H1 Corniche Palace Cairo (M3; 3 photos; 14:00/12:00; tiers; rooms 101–108 as R1–R8, R5 blocked
  D+5–D+9), H2 Zamalek Garden Hotel (M4; two rooms at 800, no reviews), H4 Karnak View Luxor (M6).
  HB1 U1 completed stay in 107 (no review), HB2 U1 101 D+20–D+22, HB3 expired hold, HB4 U2 108 D+5–D+6 (900),
  HB5 U2 104 D+6–D+7, HB6 U1 cancelled. RV1: eleven reviews on H1 from completed stays, one by U5.
- **Itineraries**: I1 "Cairo and Luxor in four days", I2 "Five days on the Nile" (public, photos, budget,
  transport), I3 "Sixty days across Egypt" (60 days, public) and U2's clone I3c, I4 "Budget weekend in Luxor"
  (4,500 EGP), I5 mixed EGP + USD, I6 U5 public, I7 U2 public (reported).
- **Blog**: P1 U1 draft (2 tags, 1 image), P2 U1 "Sunrise over the Nile" (egypt, nile, 2 images; C1 and L1 by U2;
  C2 reported; U5's comment), P3 U2, P4–P14 "Luxor notes …" by 11 different users with distinct scores except
  P13/P14 (tie, different dates), P15 U5, P16 U6; C3 on P3 and P6 are unreported (MOD1).
- **Admin**: REP1 P5, REP2 C2, REP3 a review, REP4 I7 (four different reporters); U3 suspended; the audit log has
  the provider, moderator and suspension entries. **FX1**: today's EGP and USD rates (live with `FXRATES_API_KEY`,
  otherwise fixed fallback rates). **FXF**: set `FXRATES_API_URL=http://127.0.0.1:9/latest`, restart the backend
  and run `reapply --stale-fx`.

## How it works

The script boots the compiled backend inside its own process on a random local port, with the same `.env`, and
creates nearly everything through the public API, so records pass the normal validation, transactions, audit
log and notifications. A payment is: accept policies, `POST /api/payments`, confirm the PaymentIntent with
Stripe's test card, then apply it exactly like the `payment_intent.succeeded` webhook. States that cannot be
reached through the API at seeding time are set directly after the record was created normally: F6 and its
booking moved into the past (then the app's own maintenance completes them), completed stays moved into the
past, FB7/HB3 holds aged past ten minutes (then the app's own expiry releases them and cancels the intent), and
post dates for the P13/P14 tie.

## Checked

Against a disposable MongoDB replica set with `--fake-stripe`: `seed` finished in about 16 s; `verify` passed 44 of
45 rows. The one left is the Stripe row, which needs the real setup (Stripe test keys, no fake intents);
`reapply` and `reset --confirm` ran again on the same database.

The platform currency is EGP, as the guide expects. Payments made in USD before the switch would make admin
analytics answer 503 (mixed currencies), so run `reset --confirm <db>` on the evaluation database before seeding.
