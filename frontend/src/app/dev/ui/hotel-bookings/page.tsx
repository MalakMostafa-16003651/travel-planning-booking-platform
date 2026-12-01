import { notFound } from 'next/navigation';
import { Card } from '@/components/ui/card';
import { HotelBookingsSummary } from '@/features/hotel-bookings/summary';
import { getServerSession } from '@/lib/api/server-session';

export const dynamic = 'force-dynamic';

// Development preview of Osama's HotelBookingsSummary, the block Ismail mounts on /bookings.
// It reads the signed-in traveler's real reservations, so sign in as a traveler first.
export default async function HotelBookingsGalleryPage() {
  if (process.env.NODE_ENV !== 'development') notFound();
  const user = await getServerSession();
  return (
    <div className="stack">
      <h1 className="m-0">Hotel bookings: summary for the /bookings hub</h1>
      <p className="m-0 text-muted">
        <code>{'import { HotelBookingsSummary } from \'@/features/hotel-bookings/summary\''}</code>, mounted as <code>{'<HotelBookingsSummary />'}</code> in a
        Server Component after the page has checked the session and the USER role.
      </p>
      <Card>
        {user?.role === 'USER' ? <HotelBookingsSummary /> : <p className="m-0">Sign in as a traveler to see the summary with your own reservations.</p>}
      </Card>
    </div>
  );
}
