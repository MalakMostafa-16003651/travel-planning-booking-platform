import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { loginHref } from '@/config/routes';
import { nightsBetween } from '@/features/hotels/date-only';
import { NewHotelBookingFlow } from '@/features/hotel-bookings/new-booking-flow';
import { LoadFailed, SelectionProblem, TravelerOnly } from '@/features/hotel-bookings/page-states';
import { NEW_BOOKING_PATH, hotelHref, parseSelection, selectionHref } from '@/features/hotel-bookings/selection';
import { findLiveHold, loadHotel, loadSelectedRooms } from '@/features/hotel-bookings/server';
import { checkoutPath } from '@/features/payments';
import { getServerSession } from '@/lib/api/server-session';

// Rendering: dynamic SSR. The session, room prices and availability belong to this request and change by the
// minute, so nothing is cached; the guest form itself is a client component.
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Book a hotel', robots: { index: false } };

type Query = Record<string, string | string[] | undefined>;

export default async function NewHotelBookingPage({ searchParams }: { searchParams: Promise<Query> }) {
  const raw = (await searchParams).selection;
  const selection = parseSelection(Array.isArray(raw) ? raw[0] : raw);
  const user = await getServerSession();
  // ACC-10: a guest signs in and comes back to the same rooms.
  if (!user) redirect(loginHref(selection ? selectionHref(selection) : NEW_BOOKING_PATH));
  if (user.role !== 'USER') return <TravelerOnly />;
  if (!selection) {
    return <SelectionProblem title="Choose your rooms first" message="We could not read which rooms you picked. Search for a hotel, choose one or more rooms and continue to booking from there." />;
  }

  // The backend's "today" is the UTC calendar date (hotel-booking.dates.ts), so the same rule is used here.
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const back = hotelHref(selection);
  if (selection.checkIn < today) {
    return <SelectionProblem title="These dates have passed" message="Check-in cannot be in the past. Choose new dates for this hotel." href={back} action="Choose new dates" />;
  }

  const [hotel, chosen, liveHold] = await Promise.all([loadHotel(selection.hotelId), loadSelectedRooms(selection), findLiveHold(selection, now)]);
  if (hotel.kind === 'not-found' || (hotel.kind === 'ok' && !hotel.data.isActive) || chosen.kind === 'not-found') {
    return <SelectionProblem title="This hotel is not available" message="The hotel you chose can no longer be booked. Search again to see other hotels." />;
  }
  if (hotel.kind !== 'ok') return <LoadFailed message={hotel.kind === 'error' ? hotel.message : 'This hotel could not be loaded.'} retryHref={selectionHref(selection)} />;
  if (chosen.kind !== 'ok') return <LoadFailed message={chosen.kind === 'error' ? chosen.message : 'The rooms could not be loaded.'} retryHref={selectionHref(selection)} />;
  // The traveler's own live hold blocks its rooms (they would look taken and a second hold would get 409),
  // so the page offers to continue that hold instead.
  if (liveHold) {
    return (
      <SelectionProblem
        title="You already hold these rooms"
        message="Your hold for these rooms and dates is still running. Continue to payment, or let it end and choose again."
        href={checkoutPath('hotel', liveHold.hotelBookingId)}
        action="Continue to payment"
      />
    );
  }
  if (chosen.data.missing.length > 0) {
    const many = selection.roomIds.length > 1;
    return (
      <SelectionProblem
        title={many ? 'A room you chose is no longer free' : 'This room is no longer free'}
        message={`${many ? 'At least one of the rooms' : 'The room'} you chose has been booked or closed for these dates. Nothing was held. Choose rooms again.`}
        href={back}
        action="Choose rooms again"
      />
    );
  }
  const h = hotel.data;
  return (
    <NewHotelBookingFlow
      key={user.userId}
      travelerId={user.userId}
      selection={selection}
      hotel={{ hotelId: h.hotelId, name: h.name, address: h.address, city: h.city, countryCode: h.countryCode, checkInTime: h.checkInTime, checkOutTime: h.checkOutTime, cancellationTiers: h.cancellationTiers }}
      rooms={chosen.data.rooms}
      nights={nightsBetween(selection.checkIn, selection.checkOut)}
    />
  );
}
