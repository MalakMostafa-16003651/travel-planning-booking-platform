'use client';

import { useState } from 'react';
import { ReviewEditor, ReviewList, type Review } from '@/features/reviews';

/**
 * A completed stay on /bookings/hotels/[id]: the traveler's review (HTL-23) and the hotel's reviews (HTL-24). The
 * page passes this reservation's own review, read from GET /api/hotel-bookings/:id/review, so it can be edited or
 * deleted after a reload. Saving or deleting reloads the list, so the review and the average update at once.
 */
export function StayReviews({ hotelBookingId, hotelId, review }: { hotelBookingId: string; hotelId: string; review: Review | null }) {
  const [version, setVersion] = useState(0);
  return (
    <div className="grid gap-6">
      <ReviewEditor hotelBookingId={hotelBookingId} initialReview={review} onSaved={() => setVersion(v => v + 1)} />
      <ReviewList hotelId={hotelId} refreshKey={version} />
    </div>
  );
}
