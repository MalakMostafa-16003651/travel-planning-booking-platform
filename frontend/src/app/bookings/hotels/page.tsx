import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { readPage } from '@/components/data-table';
import { loginHref } from '@/config/routes';
import { BookingList, GroupTabs, listHref, parseGroup } from '@/features/hotel-bookings/booking-list';
import { LoadFailed, TravelerOnly } from '@/features/hotel-bookings/page-states';
import { loadBookings } from '@/features/hotel-bookings/server';

// Rendering: dynamic SSR. The group and page live in the URL; the data is private and never cached.
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Hotel reservations', robots: { index: false } };

type Query = Record<string, string | string[] | undefined>;

export default async function HotelReservationsPage({ searchParams }: { searchParams: Promise<Query> }) {
  const query = await searchParams;
  const group = parseGroup(Array.isArray(query.group) ? query.group[0] : query.group);
  const page = readPage(query);
  const here = listHref(group, page);

  const result = await loadBookings(group, page);
  if (result.kind === 'unauthenticated') redirect(loginHref(here));
  if (result.kind === 'forbidden') return <TravelerOnly />;
  if (result.kind === 'not-found') notFound();

  return (
    <div className="stack">
      <header>
        <Link href="/bookings" className="text-sm">Your bookings</Link>
        <h1 className="m-0 mt-3">Hotel reservations</h1>
      </header>
      <GroupTabs current={group} />
      {result.kind === 'error'
        ? <LoadFailed title="Your reservations could not be loaded" message={result.message} retryHref={here} />
        : <BookingList group={group} data={result.data} serverNow={new Date().toISOString()} />}
    </div>
  );
}
