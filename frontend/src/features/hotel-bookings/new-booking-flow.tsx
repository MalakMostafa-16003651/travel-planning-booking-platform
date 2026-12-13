'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Plus, Trash2 } from 'lucide-react';
import { BookingStepper } from '@/components/booking/booking-stepper';
import { PagedNestedList } from '@/components/data-table/nested-list-pagination';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ErrorAlert } from '@/components/ui/error-alert';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { PLATFORM_CURRENCY } from '@/config/currency';
import { BookingEmailGate } from '@/features/auth/email-verification';
import { useSession } from '@/features/auth/session-provider';
import type { AvailableRoom, CancellationTier } from '@/features/hotels/hotel-detail/types';
import type { HotelSelection } from '@/features/hotels/hotel-search/types';
import { checkoutPath } from '@/features/payments';
import { ApiError, apiClient } from '@/lib/api/client';
import {
  NO_ERRORS, guestsIn, hasErrors, initialDrafts, readServerErrors, toRequestRooms, validateDrafts,
  type AllocationErrors, type RoomDraft,
} from './allocation';
import { count, formatStayDate, guestLine, money, tierLines } from './format';
import { LinkButton } from './link-button';
import { RequestError } from './request-error';
import { MAX_GUESTS_PER_FIELD, hotelHref, sameStay, selectionHref } from './selection';
import type { CreateHotelBookingRequest, HotelBooking, HotelBookingPage } from './types';

export interface BookingHotel {
  hotelId: string;
  name: string;
  address: string;
  city: string;
  countryCode: string;
  checkInTime: string;
  checkOutTime: string;
  cancellationTiers: CancellationTier[];
}

const MAX_RECOVERY_PAGES = 5;

/** The signed-in account is no longer the one that opened the page; nothing was sent. */
class AccountChangedError extends Error {
  constructor() { super('You are now signed in with a different account, so nothing was held. The page is reloading for that account.'); }
}
const CHILD_AGES = Array.from({ length: 18 }, (_, age) => age);

function bookingSteps(roomsHref: string) {
  return [
    { id: 'rooms', label: 'Choose rooms', href: roomsHref },
    { id: 'guests', label: 'Guests and price' },
    { id: 'payment', label: 'Payment' },
  ];
}

/**
 * A hold that reached the server although its answer did not reach the browser (network drop or 5xx after the
 * commit). Only a PENDING hold for exactly these rooms, created after this attempt began, counts.
 */
async function findHoldFor(selection: HotelSelection, since: number): Promise<HotelBooking | undefined> {
  for (let page = 1; page <= MAX_RECOVERY_PAGES; page += 1) {
    const list = await apiClient<HotelBookingPage>(`/hotel-bookings?group=UPCOMING&page=${page}`);
    const match = list.items.find(booking => booking.status === 'PENDING' && sameStay(booking, selection)
      && new Date(booking.createdAt).getTime() >= since - 60_000);
    if (match || page * list.pageSize >= list.total) return match;
  }
  return undefined;
}

export function NewHotelBookingFlow({ selection, hotel, rooms, nights, travelerId }: {
  selection: HotelSelection;
  hotel: BookingHotel;
  /** The chosen rooms with today's price and capacity, in the selection's order. */
  rooms: AvailableRoom[];
  nights: number;
  /** The traveler who opened this page (server session). The guests entered here belong to that account only. */
  travelerId: string;
}) {
  const router = useRouter();
  const { user, loading: sessionLoading } = useSession();
  // Another account signed in (or this one signed out) in this browser since the page opened.
  const accountChanged = !sessionLoading && user?.userId !== travelerId;
  const [drafts, setDrafts] = useState<RoomDraft[]>(() => initialDrafts(rooms, selection.adults, selection.childrenAges));
  const [attempted, setAttempted] = useState(false);
  const [serverErrors, setServerErrors] = useState<AllocationErrors>(NO_ERRORS);
  const [failure, setFailure] = useState<unknown>(null);
  const [holding, setHolding] = useState(false);
  const [held, setHeld] = useState<HotelBooking | null>(null);
  const submitting = useRef(false);
  const alertRef = useRef<HTMLDivElement>(null);

  const here = selectionHref(selection);
  const roomsHref = hotelHref(selection);
  const currency = rooms[0]?.currency ?? PLATFORM_CURRENCY;
  const lines = rooms.map(room => ({ room, subtotal: nights * room.pricePerNight }));
  const estimate = lines.reduce((sum, line) => sum + line.subtotal, 0);
  const totals = drafts.reduce((sum, draft) => ({ adults: sum.adults + draft.adults, children: sum.children + draft.childrenAges.length }), { adults: 0, children: 0 });

  const validation = useMemo(() => validateDrafts(drafts, rooms), [drafts, rooms]);
  // Before the first attempt only the capacity rule shows, so a half-filled form is not covered in errors.
  const shown: AllocationErrors = attempted
    ? { general: [...validation.general, ...serverErrors.general], rooms: merge(validation.rooms, serverErrors.rooms) }
    : { general: serverErrors.general, rooms: merge(capacityOnly(validation.rooms), serverErrors.rooms) };

  useEffect(() => {
    if (failure != null) alertRef.current?.focus();
  }, [failure]);

  // The draft belongs to the traveler who opened the page: when the account changes, clear it at once so the
  // next account never submits (or sees) guests entered by the previous one.
  useEffect(() => {
    if (!accountChanged) return;
    setDrafts(initialDrafts(rooms, selection.adults, selection.childrenAges));
    setAttempted(false);
    setServerErrors(NO_ERRORS);
    setFailure(null);
  }, [accountChanged, rooms, selection.adults, selection.childrenAges]);

  /** The account whose cookies will authorize the hold, checked just before sending it. */
  async function sameTraveler(): Promise<boolean> {
    try {
      const current = await apiClient<{ userId: string }>('/auth/me');
      return current.userId === travelerId;
    } catch {
      return false;
    }
  }

  function update(index: number, change: (draft: RoomDraft) => RoomDraft) {
    setDrafts(current => current.map((draft, position) => (position === index ? change(draft) : draft)));
    setServerErrors(NO_ERRORS);
    setFailure(null);
  }

  function focusFirstError(errors: AllocationErrors) {
    const roomId = drafts.find(draft => errors.rooms[draft.roomId]?.length)?.roomId;
    const target = roomId ? `room-${roomId}-adults` : 'guest-errors';
    requestAnimationFrame(() => document.getElementById(target)?.focus());
  }

  function proceed(booking: HotelBooking) {
    // The server's total is the real one. If it differs from the estimate (a price changed a moment ago),
    // say so before payment instead of opening checkout silently.
    if (booking.totalPrice === estimate && booking.currency === currency) {
      router.push(checkoutPath('hotel', booking.hotelBookingId));
      return;
    }
    setHeld(booking);
    submitting.current = false;
    setHolding(false);
  }

  async function hold() {
    if (submitting.current || held || accountChanged) return;
    setAttempted(true);
    setFailure(null);
    setServerErrors(NO_ERRORS);
    if (hasErrors(validation)) {
      focusFirstError(validation);
      return;
    }
    submitting.current = true;
    setHolding(true);
    const startedAt = Date.now();
    const body: CreateHotelBookingRequest = { hotelId: selection.hotelId, checkIn: selection.checkIn, checkOut: selection.checkOut, rooms: toRequestRooms(drafts) };
    try {
      // The cookies may belong to another account than the one that opened this page (switched in another tab).
      if (!(await sameTraveler())) {
        setFailure(new AccountChangedError());
        submitting.current = false;
        setHolding(false);
        router.refresh();
        return;
      }
      // ONE request for every room: the backend holds them together or not at all (HTL-18). The expected-user
      // header lets the shared proxy re-check the account at the moment of the write if it guards this route.
      proceed(await apiClient<HotelBooking>('/hotel-bookings', {
        method: 'POST', body: JSON.stringify(body), headers: { 'X-Expected-User-Id': travelerId },
      }));
      return; // Keep the button locked while checkout opens.
    } catch (error) {
      // No answer is not proof that nothing was held. Look before letting the traveler try again.
      if (error instanceof ApiError && (error.status === 0 || error.status >= 500)) {
        const found = await findHoldFor(selection, startedAt).catch(() => undefined);
        if (found) { proceed(found); return; }
      }
      if (error instanceof ApiError && error.status === 400 && Object.keys(error.fields).length) {
        const read = readServerErrors(error.fields, drafts);
        setServerErrors(read);
        focusFirstError(read);
      } else {
        setFailure(error);
      }
    }
    submitting.current = false;
    setHolding(false);
  }

  const conflict = failure instanceof ApiError && failure.status === 409;
  const gone = failure instanceof ApiError && failure.status === 404;

  return (
    <div className="stack">
      <BookingStepper steps={bookingSteps(roomsHref)} current="guests" />
      <h1 className="m-0">Who is staying?</h1>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="grid min-w-0 gap-6">
          <Card className="grid gap-3">
            <div>
              <h2 className="m-0">{hotel.name}</h2>
              <p className="m-0 text-sm text-muted">{hotel.address}, {hotel.city}, {hotel.countryCode}</p>
            </div>
            <dl className="m-0 grid gap-3 text-sm sm:grid-cols-3">
              <div><dt className="text-muted">Check-in</dt><dd className="m-0 font-semibold text-ink">{formatStayDate(selection.checkIn)}, from {hotel.checkInTime}</dd></div>
              <div><dt className="text-muted">Check-out</dt><dd className="m-0 font-semibold text-ink">{formatStayDate(selection.checkOut)}, by {hotel.checkOutTime}</dd></div>
              <div><dt className="text-muted">Length of stay</dt><dd className="m-0 font-semibold text-ink">{count(nights, 'night')}</dd></div>
            </dl>
          </Card>

          <div ref={alertRef} tabIndex={-1} className="grid gap-3 outline-none">
            {accountChanged && (
              <div className="grid gap-3">
                <ErrorAlert title="Your account changed" message="You signed in with a different account, or signed out, after opening this page. The guests entered here were cleared and nothing can be held for the other account from this page." />
                <div><Button variant="secondary" onClick={() => window.location.reload()}>Reload for the current account</Button></div>
              </div>
            )}
            {failure != null && !accountChanged && (failure instanceof AccountChangedError ? (
              <ErrorAlert title="Your account changed" message={failure.message} />
            ) : conflict ? (
              <>
                <ErrorAlert title="These rooms could not be held" message={`${failure instanceof Error ? failure.message : 'A room is no longer available'}. Nothing was held, so no room is reserved for you. Choose rooms again.`} />
                <div><LinkButton href={roomsHref} variant="secondary">Choose rooms again</LinkButton></div>
              </>
            ) : gone ? (
              <>
                <ErrorAlert title="This stay can no longer be booked" message="The hotel or one of these rooms is no longer available. Nothing was held." />
                <div><LinkButton href="/hotels" variant="secondary">Search hotels</LinkButton></div>
              </>
            ) : <RequestError error={failure} returnTo={here} />)}
          </div>

          <form noValidate onSubmit={event => { event.preventDefault(); void hold(); }} aria-busy={holding} className="grid gap-5">
            <fieldset disabled={holding || !!held || accountChanged} className="m-0 grid min-w-0 gap-5 border-0 p-0">
              <legend className="sr-only">Guests in each room</legend>
              {rooms.map((room, index) => (
                <RoomGuests
                  key={room.roomId}
                  position={index + 1}
                  room={room}
                  nights={nights}
                  draft={drafts[index]}
                  errors={shown.rooms[room.roomId] ?? []}
                  onChange={change => update(index, change)}
                />
              ))}
            </fieldset>
            <div id="guest-errors" tabIndex={-1} className="grid gap-2 outline-none">
              {shown.general.map(message => <ErrorAlert key={message} title="Check the guests" message={message} />)}
            </div>
            <p className="m-0 text-sm text-muted" aria-live="polite">
              Assigned: {guestLine(totals.adults, totals.children)} in {count(rooms.length, 'room')}.
              {' '}You searched for {guestLine(selection.adults, selection.childrenAges.length)}.
            </p>
          </form>

          <Card className="grid gap-2 text-sm">
            <h2 className="m-0 text-base">If you cancel</h2>
            {hotel.cancellationTiers.length
              ? <PagedNestedList className="m-0 grid list-disc gap-1 pl-5 text-muted" label="Cancellation policy pages">
                  {tierLines(hotel.cancellationTiers).map(line => <li key={line}>{line}</li>)}
                </PagedNestedList>
              : <p className="m-0 text-muted">This hotel gives no refund for cancellations.</p>}
            <p className="m-0 text-muted">The policy in force when you hold is saved with your reservation and shown again before you pay.</p>
          </Card>
        </div>

        <aside aria-label="Price summary" className="lg:sticky lg:top-6">
          <Card className="grid gap-5">
            <h2 className="m-0">Price</h2>
            <ul className="m-0 grid list-none gap-3 p-0">
              {lines.map(({ room, subtotal }) => (
                <li key={room.roomId} className="grid gap-1 border-t border-border pt-3 text-sm first:border-0 first:pt-0">
                  <span className="flex flex-wrap justify-between gap-x-3 font-semibold text-ink"><span>{room.name}</span><span>{money(subtotal, currency)}</span></span>
                  <span className="text-muted">{count(nights, 'night')} × {money(room.pricePerNight, currency)}</span>
                </li>
              ))}
            </ul>
            <p className="m-0 flex justify-between gap-3 border-t border-border pt-4 font-heading text-xl font-bold text-ink">
              <span>Total</span><span>{money(estimate, currency)}</span>
            </p>
            {held ? (
              <div role="status" className="grid gap-3">
                <p className="m-0 text-sm text-ink">
                  Your rooms are held. The hotel&apos;s price changed a moment ago, so the total for this reservation is
                  {' '}<strong>{money(held.totalPrice, held.currency)}</strong>, not the price shown above. You can still pay or let the hold end.
                </p>
                <LinkButton href={checkoutPath('hotel', held.hotelBookingId)} className="w-full">Continue to payment</LinkButton>
              </div>
            ) : (
              <>
                <p className="m-0 text-sm text-muted">
                  {rooms.length > 1
                    ? `We hold all ${count(rooms.length, 'room')} together for 10 minutes while you pay. If any room is taken, nothing is held.`
                    : 'We hold the room for 10 minutes while you pay.'}
                  {' '}Prices are fixed when you hold, and the total at payment is the hotel&apos;s own. Nothing is charged until you pay.
                </p>
                <BookingEmailGate returnTo={here}>
                  <Button disabled={holding || accountChanged} onClick={() => void hold()} className="w-full">{holding ? 'Holding your rooms…' : 'Hold rooms and continue to payment'}</Button>
                </BookingEmailGate>
              </>
            )}
            <LinkButton href={roomsHref} variant="secondary" className="w-full">Change rooms or dates</LinkButton>
          </Card>
        </aside>
      </div>
    </div>
  );
}

function RoomGuests({ position, room, nights, draft, errors, onChange }: {
  position: number;
  room: AvailableRoom;
  nights: number;
  draft: RoomDraft;
  errors: string[];
  onChange: (change: (draft: RoomDraft) => RoomDraft) => void;
}) {
  const base = `room-${room.roomId}`;
  const full = guestsIn(draft) >= room.capacity;
  const errorId = errors.length ? `${base}-errors` : undefined;
  const maxAdults = Math.min(MAX_GUESTS_PER_FIELD, Math.max(room.capacity - draft.childrenAges.length, draft.adults));

  return (
    <fieldset aria-describedby={errorId} className={`m-0 grid min-w-0 gap-4 rounded-card border bg-card p-4 ${errors.length ? 'border-danger' : 'border-border'}`}>
      <legend className="px-1 font-heading font-bold text-ink">Room {position}: {room.name}</legend>
      <p className="m-0 text-sm text-muted">
        {[room.type, room.beds ? count(room.beds, 'bed') : '', `up to ${count(room.capacity, 'guest')}`].filter(Boolean).join(' · ')}
        {' · '}{money(room.pricePerNight, room.currency)} per night, {money(nights * room.pricePerNight, room.currency)} for the stay
      </p>
      <div className="grid gap-4 sm:grid-cols-[160px_minmax(0,1fr)]">
        <div className="grid content-start gap-2">
          <label htmlFor={`${base}-adults`} className="text-sm font-semibold text-ink">Adults</label>
          <Input
            id={`${base}-adults`}
            type="number"
            inputMode="numeric"
            min={0}
            max={maxAdults}
            value={draft.adults}
            aria-invalid={errors.length > 0}
            aria-describedby={errorId}
            onChange={event => {
              const value = Math.trunc(Number(event.target.value));
              onChange(current => ({ ...current, adults: Number.isFinite(value) ? Math.max(0, Math.min(MAX_GUESTS_PER_FIELD, value)) : 0 }));
            }}
          />
        </div>
        <div className="grid content-start gap-2">
          <p className="m-0 text-sm font-semibold text-ink">Children (ages 0–17)</p>
          {draft.childrenAges.length === 0 && <p className="m-0 text-sm text-muted">No children in this room.</p>}
          {draft.childrenAges.map((age, index) => (
            <div key={index} className="flex items-center gap-2">
              <label htmlFor={`${base}-child-${index}`} className="w-20 shrink-0 text-sm text-ink">Child {index + 1}</label>
              <Select
                id={`${base}-child-${index}`}
                value={age === null ? '' : String(age)}
                aria-invalid={age === null && errors.length > 0}
                onChange={event => {
                  const value = event.target.value === '' ? null : Number(event.target.value);
                  onChange(current => ({ ...current, childrenAges: current.childrenAges.map((old, i) => (i === index ? value : old)) }));
                }}
              >
                <option value="">Choose age</option>
                {CHILD_AGES.map(option => <option key={option} value={option}>{option === 0 ? 'Under 1' : `${option} ${option === 1 ? 'year' : 'years'}`}</option>)}
              </Select>
              <button
                type="button"
                onClick={() => onChange(current => ({ ...current, childrenAges: current.childrenAges.filter((_, i) => i !== index) }))}
                aria-label={`Remove child ${index + 1} from room ${position}`}
                className="grid size-11 shrink-0 place-items-center rounded-control text-muted hover:text-danger"
              >
                <Trash2 size={16} aria-hidden="true" />
              </button>
            </div>
          ))}
          <div>
            <Button
              variant="secondary"
              disabled={full || draft.childrenAges.length >= MAX_GUESTS_PER_FIELD}
              onClick={() => onChange(current => ({ ...current, childrenAges: [...current.childrenAges, null] }))}
            >
              <Plus size={16} aria-hidden="true" />Add a child
            </Button>
            {full && <p className="m-0 mt-1 text-sm text-muted">This room is full.</p>}
          </div>
        </div>
      </div>
      {errors.length > 0 && (
        <ul id={errorId} className="m-0 grid list-none gap-1 p-0 text-sm text-danger">
          {errors.map(message => <li key={message}>{message}</li>)}
        </ul>
      )}
    </fieldset>
  );
}

function merge(a: Record<string, string[]>, b: Record<string, string[]>): Record<string, string[]> {
  const out: Record<string, string[]> = { ...a };
  for (const [key, list] of Object.entries(b)) out[key] = [...(out[key] ?? []), ...list];
  return out;
}

function capacityOnly(rooms: Record<string, string[]>): Record<string, string[]> {
  return Object.fromEntries(Object.entries(rooms).map(([key, list]) => [key, list.filter(message => message.includes('holds at most'))]));
}
