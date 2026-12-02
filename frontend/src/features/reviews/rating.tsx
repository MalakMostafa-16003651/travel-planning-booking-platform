import { Star } from 'lucide-react';

/** Stars for a 1-5 rating. The number is always in the accessible name, never shown by the stars alone. */
export function RatingStars({ rating, size = 16 }: { rating: number; size?: number }) {
  const full = Math.round(rating);
  return (
    <span role="img" aria-label={`${rating} out of 5 stars`} className="inline-flex items-center gap-0.5 text-sand">
      {Array.from({ length: 5 }, (_, index) => (
        <Star key={index} size={size} aria-hidden="true" fill={index < full ? 'currentColor' : 'none'} className={index < full ? '' : 'text-border'} />
      ))}
    </span>
  );
}

function formatAverage(value: number): string {
  return new Intl.NumberFormat('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 2 }).format(value);
}

/** HTL-24: the hotel's average and number of ratings, exactly as the backend computed them. */
export function RatingSummary({ averageRating, ratingCount }: { averageRating: number | null; ratingCount: number }) {
  if (averageRating === null || ratingCount === 0) {
    return <p className="m-0 text-sm text-muted">No ratings yet.</p>;
  }
  return (
    <div className="flex flex-wrap items-center gap-3">
      <span className="font-heading text-3xl font-bold tabular-nums text-ink">{formatAverage(averageRating)}</span>
      <span className="grid gap-1">
        <RatingStars rating={averageRating} size={18} />
        <span className="text-sm text-muted">{ratingCount} {ratingCount === 1 ? 'rating' : 'ratings'} · average out of 5</span>
      </span>
    </div>
  );
}
