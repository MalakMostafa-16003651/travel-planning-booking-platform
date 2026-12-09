import Link from 'next/link';
import { CircleCheck } from 'lucide-react';
import { BookingLifecycle, BookingStatusBadge, effectiveStatus } from '@/components/booking/booking-status';
import { PagedNestedList } from '@/components/data-table/nested-list-pagination';
import { Card } from '@/components/ui/card';
import { PaymentRefundStatus } from '@/features/payments';
import type { Review } from '@/features/reviews';
import { CancelReservation } from './cancel-reservation';
import { count, formatStayDate, guestLine, money, tierLines } from './format';
import { HoldPanel } from './hold-panel';
import { LinkButton } from './link-button';
import { StayReviews } from './stay-reviews';
import type { HotelBooking } from './types';

/** Shown only once the server has confirmed payment (HTL-17); never before. */
function hasConfirmedReference(booking: HotelBooking): boolean {
  return !!booking.bookingReference && (booking.status === 'CONFIRMED' || booking.status === 'COMPLETED' || (booking.status === 'CANCELLED' && !!booking.paymentId));
}

/**
 * HTL-17/HTL-20/HTL-21: one reservation, entirely from GET /api/hotel-bookings/:id. Also Hicham's checkout return
 * page. Status, hold time and refund are the server's; the page never decides them itself.
 */
export function BookingDetails({ booking, serverNow, review = null }: { booking: HotelBooking; serverNow: string; review?: Review | null }) {
  const status = effectiveStatus(booking.status, booking.holdExpiresAt, serverNow);
  const today = serverNow.slice(0, 10); // The backend's "today" is the UTC date.
  const id = booking.hotelBookingId;
  const rebook = `/hotels/${encodeURIComponent(booking.hotelId)}`;
  const adults = booking.rooms.reduce((sum, room) => sum + room.adults, 0);
  const children = booking.rooms.reduce((sum, room) => sum + room.childrenAges.length, 0);
  const canCancel = booking.status === 'CONFIRMED' && booking.checkIn > today;

  return (
    <div className="stack">
      <header className="grid gap-3">
        <Link href="/bookings/hotels" className="text-sm">Hotel reservations</Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="m-0">{booking.hotelName}</h1>
          <BookingStatusBadge status={status} />
        </div>
        <BookingLifecycle status={status} />
      </header>

      {status === 'CONFIRMED' && hasConfirmedReference(booking) && (
        <div role="status" className="flex items-start gap-3 rounded-card border border-primary bg-primary/5 p-4">
          <CircleCheck size={22} aria-hidden="true" className="mt-0.5 shrink-0 text-primary" />
          <div className="grid gap-1">
            <p className="m-0 font-semibold text-ink">Your reservation is confirmed</p>
            <p className="m-0 text-sm text-body">The hotel has your booking for every room below. We also sent this to your notifications.</p>
          </div>
        </div>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="grid min-w-0 gap-6">
          <Card className="grid gap-4">
            <dl className="m-0 grid gap-4 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-muted">Booking reference</dt>
                <dd className="m-0 font-heading text-lg font-bold tracking-widest text-ink">
                  {hasConfirmedReference(booking) ? booking.bookingReference : <span className="font-body text-sm font-normal tracking-normal text-muted">Given once your payment is confirmed</span>}
                </dd>
              </div>
              <div><dt className="text-muted">Guests</dt><dd className="m-0 font-semibold text-ink">{guestLine(adults, children)}</dd></div>
              <div><dt className="text-muted">Check-in</dt><dd className="m-0 font-semibold text-ink">{formatStayDate(booking.checkIn)}, from {booking.policy.checkInTime}</dd></div>
              <div><dt className="text-muted">Check-out</dt><dd className="m-0 font-semibold text-ink">{formatStayDate(booking.checkOut)}, by {booking.policy.checkOutTime}</dd></div>
              <div><dt className="text-muted">Length of stay</dt><dd className="m-0 font-semibold text-ink">{count(booking.nights, 'night')}</dd></div>
            </dl>
          </Card>

          <section aria-labelledby="rooms-heading" className="grid gap-3">
            <h2 id="rooms-heading" className="m-0">{booking.rooms.length > 1 ? `Rooms (${booking.rooms.length})` : 'Room'}</h2>
            <ul className="m-0 grid list-none gap-3 p-0">
              {booking.rooms.map(room => (
                <li key={room.roomId} className="grid gap-1 rounded-card border border-border bg-card p-4 text-sm">
                  <span className="flex flex-wrap justify-between gap-x-3 font-semibold text-ink"><span>{room.roomName}</span><span>{money(room.subtotal, booking.currency)}</span></span>
                  <span className="text-muted">
                    {guestLine(room.adults, room.childrenAges.length)}
                    {room.childrenAges.length > 0 && ` (ages ${room.childrenAges.join(', ')})`}
                    {' · '}{count(booking.nights, 'night')} × {money(room.pricePerNight, booking.currency)}
                  </span>
                </li>
              ))}
            </ul>
            <p className="m-0 flex justify-between gap-3 font-heading text-xl font-bold text-ink"><span>Total</span><span>{money(booking.totalPrice, booking.currency)}</span></p>
          </section>

          <Card className="grid gap-2 text-sm">
            <h2 className="m-0 text-base">Cancellation policy for this reservation</h2>
            {booking.policy.cancellationTiers.length
              ? <PagedNestedList className="m-0 grid list-disc gap-1 pl-5 text-muted" label="Cancellation policy pages">
                  {tierLines(booking.policy.cancellationTiers).map(line => <li key={line}>{line}</li>)}
                </PagedNestedList>
              : <p className="m-0 text-muted">No refund for cancellations.</p>}
            <p className="m-0 text-muted">This is the policy saved when you made the reservation.</p>
          </Card>

          {booking.status === 'COMPLETED' && <StayReviews hotelBookingId={id} hotelId={booking.hotelId} ownerId={booking.userId} review={review} />}
          {canCancel && <CancelReservation hotelBookingId={id} roomCount={booking.rooms.length} />}
          {booking.status === 'CONFIRMED' && !canCancel && (
            <p className="m-0 text-sm text-muted">The check-in date has arrived, so this reservation can no longer be cancelled here.</p>
          )}
        </div>

        <aside aria-label="Payment and status" className="grid gap-4 lg:sticky lg:top-6">
          <Card className="grid gap-4">
            <StatusSummary booking={booking} status={status} rebook={rebook} serverNow={serverNow} />
            {(booking.paymentId || booking.refundId) && (
              <div className="grid gap-2 border-t border-border pt-4">
                {/* Hicham's component shows its own visible "Payment"/"Refund" (h3) headings; this h2 is for
                    screen readers only, so the outline stays in order without a duplicate visible heading. */}
                <h2 className="sr-only">Payment and refund</h2>
                <PaymentRefundStatus paymentId={booking.paymentId} refundId={booking.refundId} currency={booking.currency} />
              </div>
            )}
          </Card>
        </aside>
      </div>
    </div>
  );
}

function StatusSummary({ booking, status, rebook, serverNow }: { booking: HotelBooking; status: ReturnType<typeof effectiveStatus>; rebook: string; serverNow: string }) {
  if (status === 'PENDING' && booking.holdExpiresAt) {
    return <HoldPanel hotelBookingId={booking.hotelBookingId} expiresAt={booking.holdExpiresAt} serverNow={serverNow} totalPrice={booking.totalPrice} currency={booking.currency} rebookHref={rebook} />;
  }
  if (status === 'EXPIRED') {
    return (
      <div className="grid gap-3">
        <p className="m-0 font-semibold text-ink">Your hold ended</p>
        <p className="m-0 text-sm text-muted">Payment did not arrive within 10 minutes, so every room was released. If a payment went through at the last moment, it is refunded in full automatically.</p>
        <LinkButton href={rebook}>Choose rooms again</LinkButton>
      </div>
    );
  }
  if (status === 'CANCELLED') {
    const byHotel = booking.cancelledBy === 'HOTEL';
    return (
      <div className="grid gap-2 text-sm">
        <p className="m-0 font-semibold text-ink">{byHotel ? 'The hotel cancelled this reservation' : 'You cancelled this reservation'}</p>
        {booking.cancelledAt && <p className="m-0 text-muted">Cancelled on {new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(new Date(booking.cancelledAt))} UTC.</p>}
        <p className="m-0 text-muted">
          {booking.refundAmount ? `Refund: ${money(booking.refundAmount, booking.currency)}.` : 'No refund is due for this cancellation.'}
          {booking.refundAmount && !booking.refundId && booking.refundStatus === 'PENDING' ? ' It has been requested and is being sent.' : ''}
        </p>
      </div>
    );
  }
  if (status === 'COMPLETED') {
    return <p className="m-0 text-sm text-muted">Your stay is complete. Thank you for staying with {booking.hotelName}.</p>;
  }
  return (
    <div className="grid gap-1 text-sm">
      <p className="m-0 font-semibold text-ink">Paid and confirmed</p>
      <p className="m-0 text-muted">Show your booking reference at check-in.</p>
    </div>
  );
}
