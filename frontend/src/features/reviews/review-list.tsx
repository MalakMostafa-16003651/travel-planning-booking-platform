'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { MessageSquareReply } from 'lucide-react';
import { Pagination, pageCount } from '@/components/data-table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorAlert } from '@/components/ui/error-alert';
import { LoadingState } from '@/components/ui/loading-state';
import { useSession } from '@/features/auth/session-provider';
import { ReportAction } from '@/features/reports';
import { ApiError, apiClient } from '@/lib/api/client';
import { RatingStars, RatingSummary } from './rating';
import type { HotelReviewsPage, Review } from './types';

/** What a consumer's per-review action (Lama's HTL-26 reply button) receives. */
export interface ReviewActionContext {
  review: Review;
  /** Reloads the current page and the rating summary, for example after a reply is saved or removed. */
  refresh: () => void;
}

export interface ReviewListProps {
  hotelId: string;
  /**
   * Optional action under each review, such as Lama's moderator reply button (HTL-26). Called for every review the
   * viewer can see; return null where it does not apply. The list itself only shows replies, read-only.
   */
  renderReviewAction?: (context: ReviewActionContext) => ReactNode;
  /** Change it to make the list reload from page 1, for example after the traveler saves a review elsewhere. */
  refreshKey?: number | string;
  /** Heading level of the section title, so the list fits the host page's outline. */
  headingLevel?: 2 | 3;
}

/** `viewer` is the account the page was read for: what a page holds depends on who reads it (hidden reviews). */
type State =
  | { kind: 'loading' }
  | { kind: 'ok'; data: HotelReviewsPage; viewer: string | null }
  | { kind: 'error'; message: string };

const dateFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

function message(error: unknown): string {
  if (error instanceof ApiError && error.status === 404) return 'This hotel is not available.';
  if (error instanceof ApiError && error.status === 429) return 'Too many requests. Please wait a moment and try again.';
  if (error instanceof ApiError && error.status === 0) return error.message;
  return 'Reviews could not be loaded right now.';
}

/**
 * HTL-24: a hotel's average rating, number of ratings and its reviews, newest first, in the backend's pages of 10.
 * Everything shown is what GET /api/hotels/:id/reviews returns for this viewer: hidden reviews arrive only for their
 * author and admins, and deactivated authors arrive as "Deleted user". Replies are read-only here (HTL-26 actions
 * belong to Lama's moderator UI, through renderReviewAction).
 */
export function ReviewList({ hotelId, renderReviewAction, refreshKey, headingLevel = 2 }: ReviewListProps) {
  const { user, loading: sessionLoading } = useSession();
  const viewer = user?.userId ?? null;
  const [page, setPage] = useState(1);
  const [version, setVersion] = useState(0);
  const [state, setState] = useState<State>({ kind: 'loading' });
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  const Heading = headingLevel === 3 ? 'h3' : 'h2';

  // A new refreshKey starts again from the first page, where a new review appears (newest first).
  const lastKey = useRef(refreshKey);
  useEffect(() => {
    if (lastKey.current === refreshKey) return;
    lastKey.current = refreshKey;
    setPage(1);
    setVersion(v => v + 1);
  }, [refreshKey]);

  // A different account (sign-in, sign-out or a switch in another tab) starts again from page 1 for that viewer.
  const lastViewer = useRef(viewer);
  useEffect(() => {
    if (sessionLoading || lastViewer.current === viewer) return;
    lastViewer.current = viewer;
    setState({ kind: 'loading' });
    setPage(1);
    setVersion(v => v + 1);
  }, [viewer, sessionLoading]);

  useEffect(() => {
    const controller = new AbortController();
    const readFor = viewer;
    // Keep the rows on screen while the same viewer changes page; never across viewers (see the render below).
    setState(current => (current.kind === 'ok' && current.viewer === readFor ? current : { kind: 'loading' }));
    void apiClient<HotelReviewsPage>(`/hotels/${encodeURIComponent(hotelId)}/reviews?page=${page}`, { signal: controller.signal })
      .then(data => {
        if (controller.signal.aborted) return;
        setState({ kind: 'ok', data, viewer: readFor });
        if (moved.current) { moved.current = false; heading.current?.focus(); }
      })
      .catch(error => { if (!controller.signal.aborted) setState({ kind: 'error', message: message(error) }); });
    return () => controller.abort();
    // `viewer` is read through readFor; a viewer change reloads through the effect above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hotelId, page, version]);

  // Rows read for another account are never drawn, not even for one render after a switch.
  const shown: State = state.kind === 'ok' && state.viewer !== viewer ? { kind: 'loading' } : state;

  const refresh = useCallback(() => setVersion(v => v + 1), []);

  function goTo(next: number) {
    moved.current = true;
    setPage(next);
  }

  return (
    <section aria-labelledby={`reviews-${hotelId}`} className="grid gap-4">
      <Heading id={`reviews-${hotelId}`} ref={heading} tabIndex={-1} className="m-0 outline-none">Guest reviews</Heading>
      {shown.kind === 'loading' && <LoadingState label="Loading reviews…" />}
      {shown.kind === 'error' && (
        <div className="grid gap-3">
          <ErrorAlert title="We couldn’t load the reviews" message={shown.message} />
          <div><Button variant="secondary" onClick={refresh}>Try again</Button></div>
        </div>
      )}
      {shown.kind === 'ok' && (
        <>
          <RatingSummary averageRating={shown.data.averageRating} ratingCount={shown.data.ratingCount} />
          {shown.data.items.length === 0 ? (
            <EmptyState title={shown.data.total > 0 ? 'No reviews on this page' : 'No reviews yet'} description={shown.data.total > 0 ? undefined : 'Guests can review a hotel after a completed stay.'} />
          ) : (
            <ul className="m-0 grid list-none gap-3 p-0">
              {shown.data.items.map(review => (
                <li key={review.reviewId}>
                  <ReviewItem review={review} own={!!user && review.author.userId === user.userId} action={renderReviewAction?.({ review, refresh })} />
                </li>
              ))}
            </ul>
          )}
          {shown.data.total > 0 && (
            <Pagination
              page={shown.data.page}
              totalPages={pageCount(shown.data)}
              total={shown.data.total}
              pageSize={shown.data.pageSize}
              label="Review pages"
              onPageChange={goTo}
            />
          )}
        </>
      )}
    </section>
  );
}

function ReviewItem({ review, own, action }: { review: Review; own: boolean; action?: ReactNode }) {
  return (
    <article className="grid gap-2 rounded-card border border-border bg-card p-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <RatingStars rating={review.rating} />
        <span className="text-sm font-semibold text-ink">{review.author.name}</span>
        {own && <Badge tone="info">Your review</Badge>}
        <span className="text-sm text-muted">{dateFormat.format(new Date(review.createdAt))}</span>
        {review.isHidden && <Badge tone="warning">Hidden by a moderator</Badge>}
      </div>
      {review.isHidden && <p className="m-0 text-sm text-muted">Only you and administrators can see this review, and it does not count in the average.</p>}
      {review.comment ? <p className="m-0 whitespace-pre-line break-words text-body">{review.comment}</p> : <p className="m-0 text-sm text-muted">Rating only, no written review.</p>}
      {review.reply && (
        <div className="grid gap-1 rounded-control border-l-4 border-primary bg-canvas p-3">
          <p className="m-0 flex items-center gap-2 text-sm font-semibold text-ink">
            <MessageSquareReply size={16} aria-hidden="true" />Response from the hotel
          </p>
          <p className="m-0 whitespace-pre-line break-words text-sm text-body">{review.reply.text}</p>
          <p className="m-0 text-xs text-muted">
            {dateFormat.format(new Date(review.reply.repliedAt))}{review.reply.editedAt ? ' · edited' : ''}
          </p>
        </div>
      )}
      {(action || (!own && !review.isHidden)) && (
        <div className="flex flex-wrap items-center gap-3">
          {/* Arwa's GEN-09 report button; it shows only for travelers and handles guests itself. */}
          {!own && !review.isHidden && <ReportAction targetType="REVIEW" targetId={review.reviewId} />}
          {action}
        </div>
      )}
    </article>
  );
}
