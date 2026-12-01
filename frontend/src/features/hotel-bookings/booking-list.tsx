import Link from 'next/link';
import { BookingStatusBadge, effectiveStatus } from '@/components/booking/booking-status';
import { Pagination, pageCount } from '@/components/data-table';
import { EmptyState } from '@/components/ui/empty-state';
import { count, formatStayDate, money } from './format';
import { LinkButton } from './link-button';
import type { HotelBooking, HotelBookingGroup, HotelBookingPage } from './types';

export const LIST_PATH = '/bookings/hotels';

/** HTL-20 groups, as the backend defines them (Cancelled also lists Expired holds). */
export const hotelBookingGroups: { group: HotelBookingGroup; label: string }[] = [
  { group: 'UPCOMING', label: 'Upcoming' },
  { group: 'PAST', label: 'Past' },
  { group: 'CANCELLED', label: 'Cancelled' },
];

export function parseGroup(value: string | undefined): HotelBookingGroup {
  const asked = value?.toUpperCase();
  return asked === 'PAST' || asked === 'CANCELLED' ? asked : 'UPCOMING';
}

/** Group and page live in the URL; page 1 and Upcoming are left out so each list has one address. */
export function listHref(group: HotelBookingGroup, page = 1): string {
  const query = new URLSearchParams();
  if (group !== 'UPCOMING') query.set('group', group);
  if (page > 1) query.set('page', String(page));
  return query.size ? `${LIST_PATH}?${query}` : LIST_PATH;
}

export function GroupTabs({ current }: { current: HotelBookingGroup }) {
  return (
    <nav aria-label="Reservation groups" className="flex gap-2 overflow-x-auto border-b border-border">
      {hotelBookingGroups.map(({ group, label }) => (
        <Link
          key={group}
          href={listHref(group)}
          aria-current={group === current ? 'page' : undefined}
          className={`-mb-px inline-flex min-h-11 items-center border-b-2 px-4 text-sm no-underline ${group === current ? 'border-primary font-semibold text-ink' : 'border-transparent text-muted hover:text-ink'}`}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}

const empty: Record<HotelBookingGroup, { title: string; description: string }> = {
  UPCOMING: { title: 'No upcoming stays', description: 'Find a hotel and your reservation will appear here.' },
  PAST: { title: 'No past stays yet', description: 'Stays appear here after their check-out date.' },
  CANCELLED: { title: 'Nothing cancelled', description: 'Cancelled reservations and holds that ended without payment appear here.' },
};

export function BookingList({ group, data, serverNow }: { group: HotelBookingGroup; data: HotelBookingPage; serverNow: string }) {
  const totalPages = pageCount(data);
  if (data.items.length === 0) {
    if (data.total > 0) {
      // A page past the end, for example after the last item of a page was cancelled.
      return <EmptyState title="This page is empty" description={`There are only ${count(totalPages, 'page')}.`} action={<LinkButton href={listHref(group)}>Go to the first page</LinkButton>} />;
    }
    return <EmptyState {...empty[group]} action={<LinkButton href="/hotels">Search hotels</LinkButton>} />;
  }
  return (
    <div className="grid gap-4">
      <ul className="m-0 grid list-none gap-4 p-0">
        {data.items.map(booking => <li key={booking.hotelBookingId}><BookingRow booking={booking} serverNow={serverNow} /></li>)}
      </ul>
      <Pagination
        page={data.page}
        totalPages={totalPages}
        total={data.total}
        pageSize={data.pageSize}
        label="Hotel reservation pages"
        hrefForPage={page => listHref(group, page)}
      />
    </div>
  );
}

export function BookingRow({ booking, serverNow }: { booking: HotelBooking; serverNow: string }) {
  const status = effectiveStatus(booking.status, booking.holdExpiresAt, serverNow);
  const confirmed = booking.status === 'CONFIRMED' || booking.status === 'COMPLETED' || (booking.status === 'CANCELLED' && !!booking.paymentId);
  const href = `/bookings/hotels/${encodeURIComponent(booking.hotelBookingId)}`;

  return (
    <article className="grid gap-3 rounded-card border border-border bg-card p-5 transition-colors duration-200 hover:border-primary sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:p-6">
      <div className="grid min-w-0 gap-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <BookingStatusBadge status={status} />
          {confirmed && booking.bookingReference && <span className="font-heading text-sm font-bold tracking-widest text-ink">{booking.bookingReference}</span>}
        </div>
        <h2 className="m-0 text-lg"><Link href={href} className="text-ink">{booking.hotelName}</Link></h2>
        <p className="m-0 text-sm text-body">{formatStayDate(booking.checkIn)} to {formatStayDate(booking.checkOut)} · {count(booking.nights, 'night')}</p>
        <p className="m-0 text-sm text-muted">
          {booking.rooms.map(room => room.roomName).join(', ')} · {count(booking.guestCount, 'guest')}
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 sm:grid sm:justify-items-end">
        <span className="font-heading text-xl font-bold tabular-nums text-ink">{money(booking.totalPrice, booking.currency)}</span>
        <LinkButton href={href} variant={status === 'PENDING' ? 'primary' : 'secondary'} aria-label={`${status === 'PENDING' ? 'Finish' : 'View'} reservation at ${booking.hotelName}, ${formatStayDate(booking.checkIn)}`}>
          {status === 'PENDING' ? 'Finish booking' : 'View details'}
        </LinkButton>
      </div>
    </article>
  );
}
