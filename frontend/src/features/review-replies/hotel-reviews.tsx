'use client';

import { ReviewList } from '@/features/reviews';
import { ReviewReplyAction } from './review-reply-action';

export interface HotelReviewsProps {
  hotelId: string;
}

/**
 * Wraps Osama's ReviewList with the HTL-26 reply action. A separate client component because
 * renderReviewAction is a function prop: the hotel detail page that mounts this is itself a Server
 * Component, and a Server Component cannot pass a callback across to a Client Component directly.
 */
export function HotelReviews({ hotelId }: HotelReviewsProps) {
  return (
    <ReviewList
      hotelId={hotelId}
      renderReviewAction={({ review, refresh }) => <ReviewReplyAction review={review} onDone={refresh} />}
    />
  );
}
