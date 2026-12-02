# Person 2 admin pages

Owner: Arwa (Person 2). All admin pages are dynamic SSR, check the session on every request,
send guests to sign in and back, and show "Access denied" to other roles. The backend's
`RolesGuard` stays the real check.

| Route | Requirements | API |
| --- | --- | --- |
| `/admin` | Admin landing | Session only. Cards for each built section (`features/admin/admin-nav.tsx`) |
| `/admin/accounts` | ACC-14, ACC-16, ACC-07a | `GET /api/admin/accounts`, `PATCH /api/admin/accounts/:id/suspend` and `/reactivate`, `POST /api/admin/users/:userId/reset-password` |
| `/admin/moderators` | ACC-13, ACC-14 | `POST /api/admin/moderators`, `GET /api/admin/providers` (picker), `GET /api/admin/accounts?role=` (list) |
| `/admin/providers` | ACC-15 | `GET /api/admin/providers?type=&page=&search=&status=` (PR #177), `PATCH /api/admin/providers/:type/:id/deactivate` and `/reactivate` |
| `/admin/reports` | GEN-09, GEN-10 | `GET /api/admin/reports?page=&status=&targetType=`, `PATCH /api/admin/reports/:id` `{ action }` |
| `/admin/content` | GEN-10 | `PATCH /api/admin/content/:type/:id/hide` and `/unhide`, `DELETE /api/admin/content/:type/:id` |
| `/admin/bookings` | ACC-17 | `GET /api/admin/bookings?page=&type=&status=&from=&to=` (read-only) |
| `/admin/audit-logs` | GEN-07 | `GET /api/admin/audit-logs?page=&action=&targetType=&from=&to=` (read-only) |

New admin pages add themselves to `adminSections`, so the menu never links to a page that does
not exist yet.

## Accounts actions

| Account | Actions |
| --- | --- |
| Administrator | None (the backend refuses them) |
| Active user or moderator | Suspend, Reset password |
| Suspended | Reactivate, Reset password |
| Deactivated by the user (ACC-12) | Reset password only; it is not reactivated from here |

- Suspend and reactivate take an optional reason (3 to 500 characters) that goes into the audit
  log. The user gets an inbox notification. Bookings stay valid and content stays visible
  (ACC-16).
- Reset password (ACC-07a) sets a temporary password that follows the registration rule. The
  backend ends the user's sessions and requires a change at the next sign-in; Malak's
  `/account/security?required=1` screen handles that. The password is not emailed or shown
  again, and the field is cleared after success.
- Each action confirms in a dialog, blocks double submission and keeps the dialog open with the
  server message on errors. A 409 (someone else changed the account first) asks the admin to
  reload. After success the list re-reads the server.

## Reports and content (GEN-09, GEN-10)

- `/admin/reports` lists open reports by default (the backend's default), newest first, ten per
  page, with the reporter's name. Filters: status (open, being resolved, dismissed, content hidden,
  content deleted) and content type, kept in the URL.
- Open reports have **Dismiss** (closes only that report), **Hide** and **Delete** (act on the
  content and close every open report about it). Each confirms in a dialog; delete explains that
  related data goes too. A 409 says another admin resolved it first. Closed reports show "Closed".
- **Moderate directly** opens `/admin/content` with the type and ID filled in.
- `/admin/content` hides, unhides or deletes any post, comment, review or public itinerary, with
  or without a report. The ID is checked before sending; Enter does nothing, so nothing happens
  without a click; delete asks again. 404 explains that the ID or type is wrong or that the
  itinerary is private (private itineraries are never moderated, ACC-11).
- Content preview links come from the content owners: itineraries open `/itineraries/{id}`
  (Kiki) and blog posts open `/blog/{id}` (admins see hidden posts there). Comments open on their
  post at `/blog/{postId}#comments`, where admins see hidden comments: `GET /api/admin/reports` adds
  `postId` to COMMENT rows through Omar's read-only `CommentsService.postIdsForComments` (#192),
  and a deleted comment has no `postId`, so its report has no link. Reviews have no page of their
  own yet, so they show type and ID only.

## Bookings and audit log (ACC-17, GEN-07)

- `/admin/bookings` lists flights and hotels together (one total, newest first) unless a type is
  chosen. Columns: reference ("No reference yet" before confirmation), Flight/Hotel, traveler
  name and email, airline or hotel, travel dates, total and status. No passenger details, as the
  backend promises.
- `totalAmount` is integer minor units (the registry's amount table), shown with
  `formatMoneyMinorUnits(totalAmount, currency)`: `15050` is $150.50.
- `/admin/audit-logs` shows only what the backend recorded (append-only): time (UTC), action,
  administrator, record type and ID, and details. Filters: action, record type and dates. Nothing
  on the page creates audit entries.
- Date filters are calendar days in the URL (`?from=2026-12-01&to=2026-12-31`) and are sent as the
  whole UTC day (`T00:00:00.000Z` to `T23:59:59.999Z`). A "from" after "to" is caught before any
  request. The shared `FilterDate` and `dateParam` helpers were added for this.

## Providers (ACC-15)

- Airlines and Hotels tabs; each lists active and deactivated providers, newest first, ten per page,
  with search (name and airline code or hotel city) and an Active/Deactivated filter in the URL.
- Deactivate (danger, confirmation): hidden from search and booking, Confirmed bookings stay valid,
  hotel holds released, moderators and Confirmed customers notified; it does not suspend moderator
  accounts. Reactivate notifies moderators. The result says how many people were notified; 409 asks
  the admin to reload.
- "Add an airline" (Airlines tab) and "Add a hotel" (Hotels tab) open the owners' forms:
  Gamila's `AirlineCreateForm` (#193) and Lama's `HotelCreateForm` (#164). The forms validate and
  show their own API errors. After a create, the page says "… was added." and shows the unfiltered
  list of that type again, where the new provider is first. Switching tabs closes an open form.
- Uses the backend provider list from PR #177 (on `develop`).

## Moderators (ACC-13, ACC-14)

- Create form: name (max 120), email, role (airline or hotel moderator), exactly one provider chosen
  in a searchable picker (ten per page from the admin provider list; deactivated providers can be
  chosen, as the backend allows, and are labelled) and a temporary password checked with the shared
  rule. Changing the role clears the chosen provider. Each field's error clears when it is edited.
- The backend returns no password. Success says the moderator manages the provider and that the
  temporary password must be given privately and changed at first sign-in. A duplicate email
  shows the server's 409 message under the email field.
- Below the form, existing airline or hotel moderators (tabs) come from the accounts list filtered by
  role, with search, status filter and the same Suspend / Reactivate / Reset password actions.

## Analytics (BON-01, bonus)

`/admin/analytics` reads `GET /api/admin/analytics?from&to&type&page` (backend from M1). It shows
paid bookings, gross revenue, refunds and net revenue per airline and hotel, ten per page, highest
net revenue first. Amounts are cents in the API and are shown with `formatMoneyMinorUnits` and the
row's currency.

- The period is the confirmation date in UTC. Without dates in the URL it shows the last 30 days.
  A "from" after "to", or more than 366 days, is explained without a request.
- An optional type filter shows only airlines or only hotels. Dates, type and page live in the URL.
- There is no grand total: a booking with two airlines counts for each airline, so counts do not
  add up. A short "How these figures are calculated" note says this in plain words.
- Empty period, past-the-end page, invalid period (400) and the backend's 503 for inconsistent
  financial records (its message is shown, no partial table) are covered.

## Account switch

`app/admin/layout.tsx` reads the session on the server and wraps every admin page in
`AdminOwnerGuard` with that `userId` (the same pattern as the notifications inbox). If the browser's
session changes to another account, for example a sign-in in a second tab that this tab notices when
it regains focus, the loaded page, its data, its action buttons and any open dialog are hidden at
once ("Checking your access…") and the page is rendered again on the server with the new cookies:
a traveler sees "Access denied", another admin sees their own view, and a signed-out visitor is
sent to sign in. The backend's role check stays the real protection.

## Landing route

Administrators land on `/admin` after sign-in. Valid return links take precedence,
including existing `/workspace/admin` bookmarks (issue #127).

## Checked

Moderators, in Chromium with sample data: empty submit shows every field error without a request,
picker search and paging, deactivated label, weak password caught, create sends the expected body
and refreshes the list, duplicate email on the field, role switch clears the provider, hotel tab,
travelers denied, no sideways scroll at 360 and 768 px.


Providers, in Chromium with sample data: 10 of 12 airlines, a deactivated row with Reactivate,
deactivate with the notified count, reactivate, search keeps the type, Hotels tab with city and
country, the hotel dialog mentions released holds, Deactivated filter, empty state, page 2, travelers
denied, no sideways scroll at 360 and 768 px.


Bookings and audit log, in Chromium with sample data: ten of fourteen bookings, cents shown as
dollars, pending booking without a reference, type and date filters sent as whole UTC days, a
reversed date range caught, status filter, audit filter and empty state, menu with all six
sections, travelers denied, no sideways scroll at 360, 768, 1024 and 1440 px.


Reports and content, in Chromium with sample data: ten open reports per page, dismiss, hide
(both reports about the item close), the status filter and its empty state, the prefilled
content form, Enter does nothing, an invalid ID and a 404, unhide, delete with confirmation,
travelers denied, no sideways scroll at 360 and 768 px.

Accounts:

In Chromium against a sample-data stand-in for the API: landing cards, admin and deactivated
rows, suspend with a reason, reactivate, short-reason and weak-password errors without a
request, temporary password set and the field cleared, a 409 race message, traveler denied,
and no sideways scroll at 360, 768, 1024 and 1440 px. `npm run typecheck` and `npm run build`
pass.

Real backend (`scripts/auth-backend.cjs`: compiled Nest, disposable MongoDB, Chrome), run locally:
- `tests/admin-accounts.spec.ts` 4/4: temporary password and the forced change at the next
  sign-in, suspend and reactivate with audit entries and notifications, the admin-only guard, and
  the two-account switch (page, actions and dialog hidden; traveler gets Access denied).
- `tests/admin-moderation.spec.ts` 5/5: dismiss, hide (all open reports close), unhide from
  Content, delete a reported comment, the comment Preview at `/blog/{postId}#comments`, direct
  moderation and the role guard. Kiki added the itinerary admin path (18/18 with #157).
- `tests/admin-providers.spec.ts` 2/2: create an airline and a hotel, validation, duplicate code,
  list refresh and audit entries.
- Backend `reports-moderation.e2e` 19/19, including `postId` for existing, hidden and deleted
  comments.
