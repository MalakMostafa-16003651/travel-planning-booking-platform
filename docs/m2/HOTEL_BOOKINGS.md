# Hotel bookings, reviews and favourites frontend (Osama, Person 6)

Requirements: HTL-16, HTL-17, HTL-18, HTL-20, HTL-21, HTL-23, HTL-24, GEN-11 (co-verifier) and bonus BON-02.
Feature folders: `frontend/src/features/hotel-bookings`, `frontend/src/features/reviews`,
`frontend/src/features/favorites`. Backend contracts: `backend/src/hotel-bookings`, `backend/src/reviews`,
`backend/src/favorites`.

## Routes and rendering

| Route | Purpose | Rendering and why | State |
| --- | --- | --- | --- |
| `/bookings/hotels/new?selection=` | Guests per room, price, one hold for every room (HTL-16, HTL-18) | Dynamic SSR (`force-dynamic`, every read `no-store`) around a client form. The session, prices and availability belong to this request and change by the minute | PR 1 |
| `/bookings/hotels` | Upcoming, Past, Cancelled (HTL-20) | Dynamic SSR | PR 2 |
| `/bookings/hotels/[id]` | Details, hold timer, confirmation, cancellation (HTL-17, HTL-20, HTL-21) | Dynamic SSR | PR 2 |
| `/favorites` | Saved hotels and public itineraries (BON-02) | Dynamic SSR | PR 4 |

Nothing here is static or ISR: every page depends on the signed-in traveler. Private pages are `noindex`.
Guests go to sign-in and come back to the same URL (ACC-10). Other roles see Access denied, because only role
USER has hotel reservations.

## `/bookings/hotels/new` (PR 1)

1. **Selection.** Lama's `RoomSelector` links here with
   `?selection=<encoded JSON>` of `HotelSelection { hotelId, roomIds, checkIn, checkOut, adults, childrenAges }`
   from `@/features/hotels/hotel-search/types`. `selection.ts` checks every field (ObjectIds, 1-10 distinct
   rooms, real `YYYY-MM-DD` dates with check-out after check-in, whole guest counts, ages 0-17). A missing or
   broken selection shows "Choose your rooms first" with a link to `/hotels`.
2. **Fresh data.** The server reads `GET /api/hotels/:id` (profile, times, cancellation tiers) and pages through
   `GET /api/hotels/:id/rooms/available?checkIn&checkOut` (no `guests`, so no capacity filter) until it finds
   every chosen room. A check-in before the server's UTC today, an unknown or deactivated hotel, or a room that
   is no longer free each gets its own page with a way back (to the hotel with the same dates, or to `/hotels`).
3. **Guests.** The selection's adults and children are spread over the rooms (one adult per room first, then
   wherever there is space). The traveler can change adults and children per room; every child needs an age
   0-17. Rules shown inline, the same as `HotelBookingsService.hold`: at least one adult in the reservation,
   at least one guest per room, no room over its `capacity`. The capacity error shows at once; the others after
   the first attempt. Focus moves to the first room with an error.
4. **Price.** Per room: nights × `pricePerNight` = subtotal, then the total, all in integer USD cents formatted
   with Hicham's `formatBookingCents`. The page says that prices are fixed when the hold is made and the total
   at payment is the hotel's own.
5. **Hold.** Inside Malak's `BookingEmailGate`, one `POST /api/hotel-bookings` with
   `{ hotelId, checkIn, checkOut, rooms: [{ roomId, adults, childrenAges }] }` for **all** rooms. The button
   locks while it runs (a double click sends one request). On 201 the browser opens
   `/checkout/hotel/{hotelBookingId}` (Hicham's `checkoutPath`). If the server's `totalPrice` differs from the
   estimate (a price changed a moment ago), the page says so and shows the server total with a Continue to
   payment link instead of opening checkout silently.
6. **Errors.** 400 field errors (`rooms.1`, `rooms.1.adults`, `checkIn`...) go next to the right room or above
   the form. 409 says "These rooms could not be held", repeats the server's reason, says nothing was held and
   links back to the hotel with the same dates. 404: the hotel or a room can no longer be booked. 401: sign in
   in a new tab, so the guests stay. 403 email: verify in a new tab. 403 role, 429 and 5xx have their own words.
7. **Lost answers.** On a network error or 5xx, the page first looks in `GET /api/hotel-bookings?group=UPCOMING`
   for a PENDING hold of exactly these rooms and dates created during this attempt, and opens its checkout if
   it exists, so a dropped response does not lead to a second attempt.
8. **Account binding (Malak's review on #175).** The form belongs to the traveler who opened the page. If the
   signed-in account changes (another tab), the guests are cleared, holding is disabled and the page offers a
   reload. Right before the POST it re-reads `/api/auth/me` and sends nothing if the account changed. The POST
   carries `X-Expected-User-Id` for the shared proxy guard.
9. **Running hold.** If the traveler already has a live PENDING hold for exactly these rooms and dates (its rooms
   look taken because the traveler's own hold blocks them), the page says "You already hold these rooms" and
   links to its checkout instead of offering a second hold.

Shared pieces used, all merged on `develop`: Lama's `HotelSelection`, `AvailableRoom`/`HotelDetail` types and
date-only helpers; Ismail's `BookingStepper`; Hicham's `checkoutPath` and `formatBookingCents`; Malak's
`apiClient`/`ApiError`, `BookingEmailGate`, `loginHref` and base UI. `HoldTimer` is not shown on this page
because there is no hold yet; checkout and the reservation page (PR 2) show it.

## APIs and units

| Endpoint | Used for | Units |
| --- | --- | --- |
| `GET /api/hotels/:id` | Hotel name, address, check-in/out times, cancellation tiers | Tiers in % and days |
| `GET /api/hotels/:id/rooms/available` | Chosen rooms with `capacity`, `pricePerNight`, `currency` | Minor units (cents) |
| `POST /api/hotel-bookings` | The one hold; returns `HotelBookingDto` (`hotelBookingId`, `totalPrice`, `holdExpiresAt`) | Minor units |
| `GET /api/hotel-bookings?group=UPCOMING&page=` | Running hold and lost-answer recovery; no `totalPages`, derived from `total`/`pageSize` | Minor units |

## Contracts

| With | Contract | State |
| --- | --- | --- |
| Lama, room selection | `/bookings/hotels/new?selection=` with `HotelSelection` (her default `bookingHref`) | Joined: the browser test starts on her hotel page, checks two rooms and continues here |
| Hicham, checkout | Links to `/checkout/hotel/{hotelBookingId}`; his return page is `/bookings/hotels/{id}` (PR 2) | Link verified by test; the return page arrives in PR 2 |
| Ismail | `BookingStepper` from `@/components/booking/booking-stepper` | Used |
| Malak | `BookingEmailGate` around the hold | Used and tested with an unverified traveler |

## How to test

From `frontend/`:

```bash
npm --prefix ../backend run build
```

```bash
npm --prefix ../backend run build:test
```

```bash
npm run build
```

```bash
npx playwright test -c playwright.hotel-bookings.config.ts
```

The config starts `scripts/hotel-bookings-backend.cjs`: the real Nest app on a throwaway MongoDB replica set
(ports 3160 and 3161). It never reads `.env` or touches Atlas, mail or Stripe. Its controls create travelers,
a hotel with several rooms, a rival traveler's hold through the real `HotelBookingsService`, and a closed room.
Set `PLAYWRIGHT_CHANNEL=chrome` to use installed Chrome. Screenshots go to
`frontend/test-results/hotel-bookings/screens/` (ignored by git).

## Checks

PR 1, 28 November 2026, student's PC, disposable local MongoDB replica set (never Atlas). Details in
`docs/work-logs/16005523.md` entry 13.

| Check | Result |
| --- | --- |
| Frontend `npm run typecheck` and `npm run build` | PASS |
| Backend `npm run build` and `npm run build:test` | PASS |
| Browser checks (installed Chrome, real Nest, `playwright.hotel-bookings.config.ts`) | 8/8 PASS |
| Full backend `npm test` | 933/951 PASS. 18 FAIL, all `read ECONNRESET` in the in-process HTTP test client (16 Swagger reads, 2 uploads); backend code unchanged from `develop`. Over a real socket `/api/docs-json` loads in about 3 s and lists every hotel booking path |
| Payment with real Stripe test mode | NOT RUN: Stripe test keys still placeholders |

PR 1 follow-up, 28 November 2026 (work log entry 15): account binding added; booking-page browser spec 10/10
PASS. The ECONNRESET failures were traced to Avast Web Shield blocking 127.0.0.1 on the student's PC. After
localhost exceptions, a rerun of only the 17 failed backend files gave 359/366: the uploads now pass, and 7
Swagger and request reads still reset locally (none on Malak's machine).

The browser cases: guest sign-in return; missing and broken selection; Lama's hotel page to two rooms, guests,
one hold (a double click sends one request) and checkout, with the stored booking checked; inline capacity,
adult and child-age errors with no request; a rival hold on one room gives 409 and nothing is held; past
check-in, unknown hotel and closed room; unverified email and a non-traveler role; 360, 768, 1024 and 1440 px
without sideways scrolling, and keyboard order.

## Known limits

- Payment itself is Hicham's checkout. With the Stripe test keys still placeholders on the student's machine,
  paying was NOT RUN by hand; the browser tests stop at the checkout URL.
- The hold expiry (HTL-18) is shown by `HoldTimer` on checkout and on the reservation page (PR 2), not here.
- The running-hold and lost-answer searches read at most 5 pages (50) of upcoming reservations.
- Lama's hotel page asks for available rooms with the whole party size as `guests`, which the backend applies
  to each room's capacity. A party bigger than every single room therefore sees no rooms there, although two
  rooms together would fit. This page itself assigns guests per room and accepts any split; reported to Lama.
