// Wire types for backend/src/reviews (ReviewDto, HotelReviewsPageDto, CreateReviewDto, UpdateReviewDto).

/** backend/src/reviews/schemas REVIEW_COMMENT_MAX_LENGTH. */
export const REVIEW_COMMENT_MAX_LENGTH = 1000;

/** ACC-12: a deactivated or missing author arrives as { userId: null, name: 'Deleted user' }. */
export interface ReviewAuthor {
  userId: string | null;
  name: string;
}

/** HTL-26: the hotel's public reply. The moderator's identity is never sent. */
export interface ReviewReply {
  text: string;
  repliedAt: string;
  editedAt?: string;
  /** Present in the hotel reviews list only for the moderator who wrote the reply. */
  isOwn?: boolean;
}

export interface Review {
  reviewId: string;
  hotelId: string;
  /** 1-5. */
  rating: number;
  comment: string | null;
  /** GEN-10: hidden reviews reach only their author and admins. */
  isHidden: boolean;
  author: ReviewAuthor;
  reply: ReviewReply | null;
  createdAt: string;
  updatedAt: string;
}

/** GET /api/hotels/:id/reviews: newest first, 10 per page, no totalPages. */
export interface HotelReviewsPage {
  items: Review[];
  page: number;
  pageSize: number;
  /** Reviews this viewer can see. */
  total: number;
  /** Average of visible ratings, two decimals; null when unrated. */
  averageRating: number | null;
  ratingCount: number;
}

/** POST /api/hotel-bookings/:id/review. */
export interface CreateReviewRequest {
  rating: number;
  comment?: string | null;
}

/** PATCH /api/reviews/:id. An empty or null comment removes the text. */
export interface UpdateReviewRequest {
  rating?: number;
  comment?: string | null;
}
