# Favourites frontend (Osama, Person 6): BON-02 (bonus)

Feature folder: `frontend/src/features/favorites`. Backend: `backend/src/favorites` (used exactly as it is; no
backend change). The hotel booking and review notes are in `docs/m2/HOTEL_BOOKINGS.md` (PRs #175, #176, #179).

## What is built

| Piece | Purpose | Rendering and why |
| --- | --- | --- |
| `FavoriteButton({ target: { type: 'hotel' \| 'itinerary', id }, onChanged?, name? })` from `@/features/favorites` | Save or remove one hotel or public itinerary | Client component; it reads and writes with the traveler's session through the `/api` proxy |
| `/favorites?tab=itineraries&page=` | Hotels and Public itineraries tabs, Remove, safe rows for unavailable targets | Dynamic SSR (`force-dynamic`, every read `no-store`, `noindex`): private to the traveler, and availability can change at any time |
| `/dev/ui/favorites?hotelId=&itineraryId=` | Development preview of the button (`next dev` only) | Development only |

### FavoriteButton

- **Pressed state:** `aria-pressed` and the visible words Save / Saved (with a filled heart), never only colour.
  The accessible name says what is saved, using `name` when given ("Save Nile View to favourites").
- **Travelers only:** the API is USER-only. A guest's click goes to sign-in and comes back to the same page
  (ACC-10). Admins and moderators see no button.
- **One request at a time:** a double click sends one POST. While the saved list loads, the button is disabled.
- **Answers:**
  - 201 or 204: the state flips, with a polite status line.
  - 409 (already saved elsewhere) or a 404 on remove: the button re-reads the real list.
  - 404 on save: "no longer available to save".
  - 401 and 429 have their own words.
- **Where the state comes from:** the favorites API has no "is this saved?" read. So one shared store reads the
  traveler's saved references from the real server pages (10 per page, at most 20 pages) once per account and
  keeps target → `favoriteId`. Every button on the page uses it, and each add or remove updates it. A different
  account starts again, so nothing crosses accounts.
- `onChanged(saved)` lets a host page refresh its own state.

### /favorites

- **Tabs and links:** Hotels (default) and Public itineraries. The tab and page are in the URL. Rows link to
  `/hotels/{hotelId}` or `/explore/itineraries/{itineraryId}`.
- **Remove:** uses Malak's `ConfirmDialog`, then `DELETE /api/favorites/{favoriteId}`, then the page refreshes.
  The hotel or itinerary itself is never changed.
- **No leaks:** when `available` is false (hotel deactivated, itinerary private, hidden or its author
  deactivated), the backend sends no content. The row then says only "This hotel/itinerary is no longer
  available" and offers Remove. No name, title or city is shown.
- **Paging:** `GET /api/favorites` has **no type filter** (hotels and itineraries are mixed, newest first, 10 per
  page). Each tab therefore reads the traveler's real server pages (with cookies, `no-store`, at most 20 pages or
  200 favourites), keeps its type in the server's order, and shows 10 per page with Arwa's `Pagination`. The
  server's own pages are not sliced or reordered; the tab only filters them. A traveler with more than 200
  favourites sees the 200 newest with a note. A `?type=` filter on the API would let each tab use server pages
  directly; I asked the backend owner in issue #141.

## APIs and units

| Endpoint | Used for |
| --- | --- |
| `GET /api/favorites?page=` | `{ items, page, pageSize, total, totalPages }`; each item `{ favoriteId, hotelId? , itineraryId?, available, hotel?, itinerary?, createdAt }` |
| `POST /api/favorites` | `{ hotelId }` or `{ itineraryId }` (exactly one). 201, 404 not available, 409 already saved |
| `DELETE /api/favorites/:favoriteId` | 204; 404 if not in the account |

No money or dates are shown apart from the saved date (UTC calendar day).

## Handoffs (posted on PR #181)

| With | Mount | State |
| --- | --- | --- |
| Lama | `FavoriteButton` on `HotelCard` and `/hotels/[id]` with `target={{ type: 'hotel', id: hotelId }}` and `name={hotel.name}` | Instructions posted; her files not edited |
| Kiki | `FavoriteButton` on `/explore/itineraries/[id]` (and public cards) with `target={{ type: 'itinerary', id: itineraryId }}` | Instructions posted; her files not edited |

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
npx playwright test -c playwright.favorites.config.ts
```

`scripts/favorites-backend.cjs` runs the real Nest app on a throwaway MongoDB replica set (port 3170) with the
reference catalog seeded. It never reads `.env` or touches Atlas, mail or Stripe. `/favorites` runs on the
production build (3171). The button runs on the development preview with `next dev` (3172), because no production
page mounts it until Lama and Kiki add it. Set `PLAYWRIGHT_CHANNEL=chrome` to use installed Chrome.

## Checks

28 November 2026, student's PC, disposable local MongoDB replica set (never Atlas), after merging `develop`
`c97f1ec`. Details in `docs/work-logs/16005523.md` entry 18.

| Check | Result |
| --- | --- |
| Frontend `npm run typecheck` (before every commit) and `npm run build` | PASS |
| Backend `npm run build` and `npm run build:test` (no backend change in this PR) | PASS |
| Browser checks, `npx playwright test -c playwright.favorites.config.ts` (installed Chrome) | **6/6 PASS** |
| Whole backend `npm test` | NOT RUN: no backend change in this PR |
| Peer check by Kiki (public itineraries, button mounted on her two read routes) | Reported on #181: her itinerary browser test and this suite 6/6 passed with the mount |

Browser cases:
- save and remove a hotel and an itinerary with `aria-pressed`, one request on a double click, state kept after a
  reload, and keyboard toggle;
- a guest is sent to sign in and back; a hotel moderator sees no button; a target saved in another tab corrects
  itself after the 409;
- tabs, links and Remove after confirmation;
- a deactivated hotel, a private itinerary, a hidden itinerary and an itinerary whose author was deactivated
  each show only "no longer available" and no names in the page;
- 11 saved hotels over two pages, with the page in the URL and a page past the end;
- guest sign-in return and admin denied on `/favorites`;
- 360-1440 px without sideways scrolling.

## Known limits

- No type filter and no "is this saved?" read in the API (see above). The cost is a few extra list reads
  per account, capped at 200 favourites.
- The button is checked on the development preview, not yet on Lama's or Kiki's pages.
