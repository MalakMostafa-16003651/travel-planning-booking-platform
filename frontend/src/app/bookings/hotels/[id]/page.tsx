import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { loginHref } from '@/config/routes';
import { AccountBound } from '@/features/hotel-bookings/account-bound';
import { BookingDetails } from '@/features/hotel-bookings/booking-details';
import { LoadFailed, TravelerOnly } from '@/features/hotel-bookings/page-states';
import { loadBooking, loadOwnReview } from '@/features/hotel-bookings/server';

// Rendering: dynamic SSR. Status, hold time and refund come from the server on every request and are private
// to the traveler, so nothing is cached. Also the return page of Hicham's hotel checkout.
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Hotel reservation', robots: { index: false } };

export default async function HotelReservationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const here = `/bookings/hotels/${encodeURIComponent(id)}`;
  const result = await loadBooking(id);
  // ACC-10: a guest signs in and comes back here. ACC-11: another traveler's reservation is simply not found.
  if (result.kind === 'unauthenticated') redirect(loginHref(here));
  if (result.kind === 'not-found') notFound();
  if (result.kind === 'forbidden') return <TravelerOnly />;
  if (result.kind === 'error') return <LoadFailed title="Hotel reservation" message={result.message} retryHref={here} />;
  // HTL-23: a completed stay shows its own review so it can be edited or deleted after a reload. If that read fails,
  // the editor still works and explains a duplicate on save.
  const review = result.data.status === 'COMPLETED' ? await loadOwnReview(id) : null;
  // Bound to the reservation's traveler: an account switch hides it at once and reads the page again (AccountBound).
  return (
    <AccountBound ownerId={result.data.userId}>
      <BookingDetails booking={result.data} serverNow={new Date().toISOString()} review={review?.kind === 'ok' ? review.data : null} />
    </AccountBound>
  );
}
