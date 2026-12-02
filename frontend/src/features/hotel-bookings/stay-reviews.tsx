'use client';

import { useState } from 'react';
import { ReviewEditor, ReviewList, type Review } from '@/features/reviews';

/**
 * A completed stay on /bookings/hotels/[id]: the traveler's review (HTL-23) and the hotel's reviews (HTL-24). The
 * page passes this reservation's own review, read from GET /api/hotel-bookings/:id/review, so it can be edited or
 * deleted after a reload. The editor is bound to the reservation's traveler (ownerId), as ReviewList is to its viewer. Saving or deleting reloads the list, so the review and the average update at once.
 */
export function StayReviews({ hotelBookingId, hotelId, ownerId, review }: { hotelBookingId: string; hotelId: string; ownerId: string; review: Review | null }) {
  const [version, setVersion] = useState(0);
  return (
    <div className="grid gap-6">
      <ReviewEditor hotelBookingId={hotelBookingId} ownerId={ownerId} initialReview={review} onSaved={() => setVersion(v => v + 1)} />
      <ReviewList hotelId={hotelId} refreshKey={version} />
    </div>
  );
}
