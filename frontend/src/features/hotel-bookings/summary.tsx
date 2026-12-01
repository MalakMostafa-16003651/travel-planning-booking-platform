import 'server-only';
import Link from 'next/link';
import { BookingStatusBadge, effectiveStatus } from '@/components/booking/booking-status';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorAlert } from '@/components/ui/error-alert';
import { hotelBookingGroups, listHref } from './booking-list';
import { count, formatStayDate, money } from './format';
import { LinkButton } from './link-button';
import { loadBookings } from './server';

/**
 * For Ismail's /bookings hub: the next hotel stay and the Upcoming/Past/Cancelled counts, each linking to
 * /bookings/hotels. A Server Component that reads with the traveler's own cookies (never cached), so it must be
 * mounted from a Server Component page that has already checked the session and the USER role.
 *
 *   import { HotelBookingsSummary } from '@/features/hotel-bookings/summary';
 *   <HotelBookingsSummary />
 */
export async function HotelBookingsSummary({ headingLevel = 2 }: { headingLevel?: 2 | 3 } = {}) {
  const [upcoming, past, cancelled] = await Promise.all([loadBookings('UPCOMING'), loadBookings('PAST'), loadBookings('CANCELLED')]);
  const Heading = headingLevel === 3 ? 'h3' : 'h2';
  const serverNow = new Date().toISOString();

  if (upcoming.kind !== 'ok') {
    return (
      <section aria-labelledby="hotel-summary" className="grid gap-4">
        <Heading id="hotel-summary" className="m-0">Hotels</Heading>
        <ErrorAlert title="Your hotel reservations could not be loaded" message="Please reload the page, or open them directly." />
        <div><Link href="/bookings/hotels">Hotel reservations</Link></div>
      </section>
    );
  }

  // Upcoming is ordered by the nearest check-in (backend HTL-20 rule).
  const [next] = upcoming.data.items;
  const totals = {
    UPCOMING: upcoming.data.total,
    PAST: past.kind === 'ok' ? past.data.total : null,
    CANCELLED: cancelled.kind === 'ok' ? cancelled.data.total : null,
  };
  const status = next ? effectiveStatus(next.status, next.holdExpiresAt, serverNow) : null;

  return (
    <section aria-labelledby="hotel-summary" className="grid gap-4">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <Heading id="hotel-summary" className="m-0">{next ? 'Next hotel stay' : 'Hotels'}</Heading>
        <Link href="/bookings/hotels">All hotel reservations</Link>
      </div>
      {next && status ? (
        <div className="grid gap-3 rounded-card border border-border bg-card p-5">
          <div className="flex flex-wrap items-center gap-3">
            <BookingStatusBadge status={status} />
            {status === 'CONFIRMED' && next.bookingReference && <span className="font-heading text-sm font-bold tracking-widest text-ink">{next.bookingReference}</span>}
          </div>
          <p className="m-0 font-heading text-lg font-bold text-ink">{next.hotelName}</p>
          <p className="m-0 text-sm text-body">{formatStayDate(next.checkIn)} to {formatStayDate(next.checkOut)} · {count(next.rooms.length, 'room')} · {count(next.guestCount, 'guest')}</p>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="font-semibold text-ink">{money(next.totalPrice, next.currency)}</span>
            <LinkButton href={`/bookings/hotels/${encodeURIComponent(next.hotelBookingId)}`}>{status === 'PENDING' ? 'Finish this booking' : 'View reservation'}</LinkButton>
          </div>
        </div>
      ) : (
        <EmptyState title="No upcoming hotel stays" description="Find a hotel and your reservation will appear here." action={<LinkButton href="/hotels">Search hotels</LinkButton>} />
      )}
      <nav aria-label="Hotel reservations by group">
        <ul className="m-0 grid list-none gap-4 p-0 sm:grid-cols-3">
          {hotelBookingGroups.map(({ group, label }) => (
            <li key={group}>
              <Link href={listHref(group)} className="flex min-h-11 items-baseline justify-between gap-3 rounded-card border border-border bg-card p-5 text-ink no-underline transition-colors duration-200 hover:border-primary">
                <span className="font-semibold">{label}</span>
                <span className="font-heading text-2xl font-bold tabular-nums">{totals[group] ?? '–'}</span>
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </section>
  );
}
