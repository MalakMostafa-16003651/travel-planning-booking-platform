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

## `/bookings/hotels/[id]` (PR 2)

The reservation as `GET /api/hotel-bookings/:id` returns it. It is also Hicham's checkout return page.

- **Header:** hotel name, Ismail's `BookingStatusBadge` and `BookingLifecycle`, built from `effectiveStatus`, so a
  PENDING hold whose time is up already reads Expired.
- **PENDING:** `HoldTimer` with the server's `holdExpiresAt` and the server render time as `serverNow`, plus
  "Continue to payment · total" to `/checkout/hotel/{id}` inside `BookingEmailGate`. When the timer ends, the
  page re-reads the server and offers to choose rooms again.
- **CONFIRMED:** "Your reservation is confirmed" and the booking reference (`HTL-` + 16 hexadecimal characters).
  The reference is shown only once the server has confirmed payment (CONFIRMED, COMPLETED, or CANCELLED after
  payment). Before that the page says "Given once your payment is confirmed".
- **Rooms:** each room with its guests (children's ages), nights × frozen price and subtotal, then the total.
  The cancellation policy shown is the snapshot saved with the reservation (`policy`).
- **Payment and refund:** Hicham's `PaymentRefundStatus` with the reservation's real `paymentId` and `refundId`.
  A cancelled reservation shows who cancelled (traveler or hotel), when, and the refund amount. If the refund
  request is still being retried (`refundStatus` PENDING without a `refundId`), the page says so.
- **Cancel (HTL-21):** only for CONFIRMED before the check-in date (server UTC date). "Check my refund" reads
  `GET /api/hotel-bookings/:id/cancellation-quote` and shows the refund, its percentage of the total and the days
  left. Malak's `ConfirmDialog` then sends `POST …/cancel` with exactly `{ confirmed: true, quoteToken }`, once,
  and the page refreshes from the server. The whole reservation is cancelled; there is no partial cancellation.
  If the backend says the quote expired or changed (409), the page fetches a fresh quote, shows it and asks the
  traveler to confirm the new amount. Nothing is cancelled at an amount the traveler has not seen. If the
  answer is lost (network error or 5xx), the page re-reads the reservation before saying anything. A
  cancellation that went through is then shown as cancelled; otherwise the page states the status it found.
- **Access:** guests sign in and come back. Another traveler's reservation, or a malformed id, gets the
  "Reservation not found" page with a 404 status (ACC-11). Other roles see Access denied.

## `/bookings/hotels` (PR 2)

Tabs Upcoming, Past and Cancelled (`?group=PAST|CANCELLED`, Upcoming by default) and `?page=`, both in the URL.
Each tab is one server page of 10 from `GET /api/hotel-bookings?group=&page=`. The backend's groups are used
as they are: Upcoming has pending and confirmed stays whose check-out is after today; Past has completed
stays and confirmed ones whose check-out has arrived; Cancelled has cancelled and expired reservations. Each
row shows the status in words, the reference (only after confirmation), hotel, dates and nights, rooms, guests
and total, with a link to the details. Pages use Arwa's `Pagination` and `pageCount` (the list has no
`totalPages`, so it comes from `total`/`pageSize`). An empty tab and a page past the end each have their own
message.

## `HotelBookingsSummary` for Ismail's `/bookings` hub (PR 2)

```tsx
import { HotelBookingsSummary } from '@/features/hotel-bookings/summary';

<HotelBookingsSummary />            // optional: headingLevel={3}
```

An async Server Component (`server-only`): it reads Upcoming, Past and Cancelled with the traveler's cookies,
never cached. It shows the next stay (status, reference once confirmed, dates, rooms, guests, total, link) and
the three counts, each linking to `/bookings/hotels`. Mount it from a Server Component page that has already
checked the session and the USER role, as the hub does. If loading fails it shows an inline error with a link
to the list instead of breaking the hub. Development preview: `/dev/ui/hotel-bookings` (signed-in traveler,
`next dev` only). It is not mounted on `/bookings` by this PR; that route is Ismail's.

## Reviews: `ReviewList`, rating summary and `ReviewEditor` (PR 3)

```tsx
import { ReviewList, ReviewEditor, RatingSummary, RatingStars } from '@/features/reviews';

<ReviewList hotelId={hotelId} renderReviewAction={({ review, refresh }) => …} refreshKey={n} />
<ReviewEditor hotelBookingId={id} initialReview={reviewOrNull} onSaved={review => …} />
```

- **`ReviewList` (HTL-24), a client component:**
  - Reads `GET /api/hotels/:id/reviews?page=`: the average (`averageRating`, two decimals) and number of
    ratings (`ratingCount`) exactly as the backend computes them, then the reviews newest first in the
    backend's pages of 10. Arwa's `Pagination` runs in callback mode, and focus returns to the heading after a
    page change.
  - Shows only what the backend returns for this viewer: a deactivated author arrives as "Deleted user"; a hidden
    review arrives only for its author or an admin and is marked "Hidden by a moderator … does not count in the
    average".
  - Hotel replies (HTL-26) are shown read-only, with "edited" when `editedAt` is set.
  - Arwa's `ReportAction` (`targetType: 'REVIEW'`) appears on other people's visible reviews (her component
    shows it only to travelers).
  - Lama's reply button plugs in through `renderReviewAction({ review, refresh })`. `refresh()` reloads the page
    and the average. `refreshKey` reloads from page 1.
- **`ReviewEditor` (HTL-23):**
  - One rating (1-5, radio buttons with words) and optional text up to 1000 characters, with a live counter.
    Errors show inline and nothing is sent until the form is valid. Saving locks the form, so a double click
    sends one request.
  - `POST /api/hotel-bookings/:id/review`, `PATCH /api/reviews/:id`, and `DELETE /api/reviews/:id` after
    Malak's `ConfirmDialog`.
  - 409 "only a completed stay" is explained. 409 "already has a review" (written in another tab) loads that
    review so it can be edited. 400 field errors go next to the field.
  - `onSaved(review | null)` lets the host refresh a list.
- **On `/bookings/hotels/[id]`:** a COMPLETED stay shows the editor and the hotel's `ReviewList` together, so the
  new rating and average appear at once. The server reads this reservation's own review with
  `GET /api/hotel-bookings/:id/review` and passes it as `initialReview`, so after a reload the traveler sees the
  review of exactly this reservation with Edit and Delete (two stays at the same hotel each show their own).
- **Backend change (approved by Malak in issue #141):** `GET /api/hotel-bookings/:id/review` in
  `backend/src/reviews`. It is owner-only (USER) and returns the existing `ReviewDto` (also when hidden). It
  answers 404 for another traveler's reservation, an unknown one, or one without a review. `ReviewDto` and every
  existing response are unchanged. It has its own e2e suite (`hotel-review-by-booking.e2e.test.ts`) and Swagger
  entry.

## APIs and units

| Endpoint | Used for | Units |
| --- | --- | --- |
| `GET /api/hotels/:id` | Hotel name, address, check-in/out times, cancellation tiers | Tiers in % and days |
| `GET /api/hotels/:id/rooms/available` | Chosen rooms with `capacity`, `pricePerNight`, `currency` | Minor units (cents) |
| `POST /api/hotel-bookings` | The one hold; returns `HotelBookingDto` (`hotelBookingId`, `totalPrice`, `holdExpiresAt`) | Minor units |
| `GET /api/hotel-bookings?group=UPCOMING&page=` | Running hold and lost-answer recovery; no `totalPages`, derived from `total`/`pageSize` | Minor units |
| `GET /api/hotel-bookings?group=UPCOMING\|PAST\|CANCELLED&page=` | The list and the hub summary | Minor units |
| `GET /api/hotel-bookings/:id` | Details: `totalPrice`, `rooms[].pricePerNight`, `rooms[].subtotal`, `refundAmount`, `policy`, `holdExpiresAt`, `paymentId`, `refundId`, `refundStatus` | Minor units |
| `GET /api/hotel-bookings/:id/cancellation-quote` | `totalPrice`, `refundAmount`, `refundPercentage`, `daysBeforeCheckIn`, `quoteToken` (5 minutes) | Minor units |
| `POST /api/hotel-bookings/:id/cancel` | Body `{ confirmed: true, quoteToken }`; returns the cancelled reservation | Minor units |
| `GET /api/payments/:id`, `GET /api/refunds/:id` | Read by Hicham's `PaymentRefundStatus` | Major units (dollars), formatted by his component |

## Contracts

| With | Contract | State |
| --- | --- | --- |
| Lama, room selection | `/bookings/hotels/new?selection=` with `HotelSelection` (her default `bookingHref`) | Joined: the browser test starts on her hotel page, checks two rooms and continues here |
| Hicham, checkout | Links to `/checkout/hotel/{hotelBookingId}`; his return page is `/bookings/hotels/{id}` | Link verified by test (PR 1); return page built in PR 2 |
| Hicham, status | `PaymentRefundStatus({ paymentId, refundId, currency })` on the details page | Mounted (PR 2); paid and refund states checked through the real endpoints and a signed webhook |
| Ismail | `HoldTimer`, `BookingStatusBadge`, `BookingLifecycle`, `effectiveStatus` | Used (PR 2) |
| Ismail, hub | `HotelBookingsSummary` from `@/features/hotel-bookings/summary` | Ready (PR 2); Ismail mounts it on `/bookings` |
| Arwa | `Pagination`, `pageCount`, `readPage` from `@/components/data-table` | Used (PR 2) |
| Kiki, ITN-27 | Hotel links can point to `/bookings/hotels/{hotelBookingId}` | Ready (PR 2); her file not edited |
| Lama, reviews | `ReviewList({ hotelId, renderReviewAction })` replaces her `ReviewsSection`; her HTL-26 reply button goes in `renderReviewAction` and calls `refresh()` | Ready (PR 3); instructions posted on #179; her files not edited |
| Arwa | `ReportAction({ targetType: 'REVIEW', targetId })` on each visible review | Used as merged (#153). Her account-switch reset fix (#173) was still open when PR 3 was built |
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

PR 2, 28 November 2026, same setup. Details in work log entry 14.

| Check | Result |
| --- | --- |
| Frontend typecheck and build; backend build and test build | PASS |
| Browser checks, `reservations.spec.ts` | 8/8 PASS (after two test-only fixes; see known limits) |
| Browser checks, `hotel-booking.spec.ts` (PR 1 page, same build) | 8/8 PASS |
| Hub summary on `/dev/ui/hotel-bookings` (`next dev`, real backend) | Checked by hand: next stay and counts shown |
| Full backend `npm test` | 940/951 PASS. 11 FAIL, all the same local `read ECONNRESET`; backend code unchanged |
| Real Stripe test-mode payment and refund | NOT RUN: Stripe test keys still placeholders |

PR 2 follow-up, 28 November 2026 (work log entry 16): a lost cancel answer now re-reads the reservation and shows
its real status. Hotel browser suite 19/19 PASS. A rerun of only the 9 failed backend files (with the Avast
localhost exceptions) gave 161/165; 4 Swagger reads still reset locally.

PR 3, 28 November 2026 (work log entry 17).

| Check | Result |
| --- | --- |
| Frontend typecheck (before every commit) and build; backend build and test build | PASS |
| New backend e2e `hotel-review-by-booking.e2e.test.ts` (two stays at one hotel, another traveler 404, no review 404, hidden, guards, Swagger) | 5/5 PASS |
| Full backend `npm test` (before the develop merge) | 944/956 PASS; 12 FAIL, all `read ECONNRESET` (cause: Avast Web Shield on the student's PC) |
| Rerun of only the 9 failed files, after the Avast localhost exceptions | 201/205 PASS; 4 Swagger `/api/docs-json` reads still reset locally |
| After merging #176: review, hotel-booking and admin-provider backend files | 90/92 PASS (2 Swagger reads reset) |
| Hotel browser suite on this branch (booking page, reservations, reviews) | 27/27 PASS |
| Real Stripe test-mode payment | NOT RUN: Stripe access pending |

The review browser cases: rate once, then edit and delete with the average following; inline errors with no
request; two stays at the same hotel each show their own review after a reload (edit and delete per
reservation); a review written in another tab is loaded for editing; only completed stays show the editor;
hidden review, "Deleted user", hotel reply and reporting; a hidden row disappears when a second traveler signs
in; pages of ten, newest first; 360-1440 px.

The PR 1 browser cases: guest sign-in return; missing and broken selection; Lama's hotel page to two rooms, guests,
one hold (a double click sends one request) and checkout, with the stored booking checked; inline capacity,
adult and child-age errors with no request; a rival hold on one room gives 409 and nothing is held; past
check-in, unknown hotel and closed room; unverified email and a non-traveler role; 360, 768, 1024 and 1440 px
without sideways scrolling, and keyboard order.

## Known limits

- Payment itself is Hicham's checkout. With the Stripe test keys still placeholders on the student's machine,
  paying was NOT RUN by hand; the browser tests stop at the checkout URL.
- The hold expiry (HTL-18) is shown by `HoldTimer` on checkout and on the reservation page, not on the
  booking form, because there is no hold yet there.
- The hub summary is not mounted on `/bookings` until Ismail adds it. Its automated browser check runs on the
  reservations list (same data, same links). The summary itself was checked by hand on the development preview
  with `next dev`, the real backend and two holds (next stay and counts 2 / 0 / 0 shown).
- "Reservation not found" is answered with HTTP 200 and a `noindex` tag rather than 404, because the `/bookings`
  segment's `loading.tsx` (Ismail's) starts streaming before `notFound()` runs. The traveler sees the right
  page and nothing about the reservation leaks.
- A hold whose time is up but that the backend's one-minute expiry sweep has not marked EXPIRED yet is in no
  list for up to a minute: Upcoming already leaves it out and Cancelled lists it only once it is EXPIRED. The
  details page already shows it as Expired.
- The running-hold and lost-answer searches read at most 5 pages (50) of upcoming reservations.
- Lama's hotel page asks for available rooms with the whole party size as `guests`, which the backend applies
  to each room's capacity. A party bigger than every single room therefore sees no rooms there, although two
  rooms together would fit. This page itself assigns guests per room and accepts any split; reported to Lama.
