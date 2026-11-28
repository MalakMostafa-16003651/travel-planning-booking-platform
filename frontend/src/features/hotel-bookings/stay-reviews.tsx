'use client';

import { useState } from 'react';
import { ReviewEditor, ReviewList } from '@/features/reviews';

/**
 * A completed stay on /bookings/hotels/[id]: the traveler's review (HTL-23) and the hotel's reviews (HTL-24). Saving
 * or deleting the review reloads the list, so the new review and the recalculated average appear at once.
 */
export function StayReviews({ hotelBookingId, hotelId }: { hotelBookingId: string; hotelId: string }) {
  const [version, setVersion] = useState(0);
  return (
    <div className="grid gap-6">
      <ReviewEditor hotelBookingId={hotelBookingId} onSaved={() => setVersion(v => v + 1)} />
      <ReviewList hotelId={hotelId} refreshKey={version} />
    </div>
  );
}
