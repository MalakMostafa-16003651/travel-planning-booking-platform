'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { ErrorAlert } from '@/components/ui/error-alert';
import { LoadingState } from '@/components/ui/loading-state';
import { useSession } from '@/features/auth/session-provider';
import { ApiError, apiClient } from '@/lib/api/client';
import { RatingStars } from './rating';
import { REVIEW_COMMENT_MAX_LENGTH, type CreateReviewRequest, type Review, type UpdateReviewRequest } from './types';

export interface ReviewEditorProps {
  hotelBookingId: string;
  /**
   * The reservation's traveler (HotelBooking.userId). The editor shows and changes the review only while this account
   * is signed in; after a switch to another account it clears at once and shows nothing of the previous review.
   */
  ownerId: string;
  /** Called after a review is created or edited (with it) or deleted (with null), e.g. to refresh a ReviewList. */
  onSaved?: (review: Review | null) => void;
  /**
   * This reservation's existing review, read by the page from GET /api/hotel-bookings/:id/review (null when it has
   * none). With it, the traveler can edit or delete the review after a reload.
   */
  initialReview?: Review | null;
}

type Mode = 'loading' | 'new' | 'saved' | 'editing' | 'already-reviewed' | 'not-eligible';
type FieldErrors = { rating?: string; comment?: string };

const ratingWords = ['', 'Poor', 'Fair', 'Good', 'Very good', 'Excellent'];

function friendly(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return 'Your session has ended. Sign in again in another tab, then try again. Your text is kept here.';
    if (error.status === 403) return 'Only the traveler who stayed can review this reservation.';
    if (error.status === 404) return 'This reservation or review is no longer in your account.';
    if (error.status === 429) return 'Too many attempts. Please wait a minute and try again.';
    if (error.status === 0) return error.message;
    if (error.status >= 500) return 'Something went wrong on our side. Your review was not saved. Please try again.';
    return error.message;
  }
  return 'Something went wrong. Please try again.';
}

/**
 * HTL-23: one rating (1-5) and an optional review of up to 1000 characters per COMPLETED reservation, whatever the
 * number of rooms. The backend decides eligibility; its 409 answers are explained, not hidden. Create, edit and
 * delete (with confirmation) of the traveler's own review.
 */
export function ReviewEditor({ hotelBookingId, ownerId, onSaved, initialReview = null }: ReviewEditorProps) {
  const id = useId();
  const { user, loading: sessionLoading } = useSession();
  const viewer = user?.userId ?? null;
  /** The account everything below was read or written for. */
  const [account, setAccount] = useState<string | null>(ownerId);
  /** Bumped on every account switch: a response that started before it is dropped (in-flight saves, deletes, reads). */
  const epoch = useRef(0);
  const [review, setReview] = useState<Review | null>(initialReview);
  const [mode, setMode] = useState<Mode>(initialReview ? 'saved' : 'new');
  const [rating, setRating] = useState<number>(initialReview?.rating ?? 0);
  const [comment, setComment] = useState(initialReview?.comment ?? '');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const submitting = useRef(false);
  const firstStar = useRef<HTMLInputElement>(null);
  const commentRef = useRef<HTMLTextAreaElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);

  // A different account (sign-in, sign-out or a switch in another tab): clear the previous traveler's review, rating,
  // text and actions at once, then read this reservation's review again only if the new account owns it.
  useEffect(() => {
    if (sessionLoading || viewer === account) return;
    epoch.current += 1;
    const started = epoch.current;
    setAccount(viewer);
    setReview(null);
    setRating(0);
    setComment('');
    setErrors({});
    setFailure('');
    setStatus('');
    setBusy(false);
    submitting.current = false;
    if (viewer !== ownerId) { setMode('new'); return; }
    setMode('loading');
    const controller = new AbortController();
    apiClient<Review>(`/hotel-bookings/${encodeURIComponent(hotelBookingId)}/review`, { signal: controller.signal })
      .then(found => {
        if (epoch.current !== started) return;
        setReview(found);
        setRating(found.rating);
        setComment(found.comment ?? '');
        setMode('saved');
      })
      .catch(error => {
        if (epoch.current !== started || controller.signal.aborted) return;
        if (!(error instanceof ApiError && error.status === 404)) setFailure(friendly(error));
        setMode('new');
      });
    return () => controller.abort();
  }, [viewer, sessionLoading, account, ownerId, hotelBookingId]);

  function startEditing() {
    setRating(review?.rating ?? 0);
    setComment(review?.comment ?? '');
    setErrors({});
    setFailure('');
    setStatus('');
    setMode('editing');
  }

  function validate(): FieldErrors {
    const found: FieldErrors = {};
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) found.rating = 'Choose a rating from 1 to 5 stars.';
    if (comment.length > REVIEW_COMMENT_MAX_LENGTH) found.comment = `Keep your review to ${REVIEW_COMMENT_MAX_LENGTH} characters or fewer.`;
    return found;
  }

  function focusError(found: FieldErrors) {
    requestAnimationFrame(() => (found.rating ? firstStar.current : commentRef.current)?.focus());
  }

  function saved(next: Review, message: string) {
    setReview(next);
    setMode('saved');
    setStatus(message);
    onSaved?.(next);
    requestAnimationFrame(() => resultRef.current?.focus());
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    setFailure('');
    const found = validate();
    setErrors(found);
    if (found.rating || found.comment) { focusError(found); return; }
    submitting.current = true;
    setBusy(true);
    const text = comment.trim() ? comment.trim() : null;
    const started = epoch.current;
    const current = () => epoch.current === started;
    try {
      if (mode === 'editing' && review) {
        const body: UpdateReviewRequest = { rating, comment: text };
        const updated = await apiClient<Review>(`/reviews/${encodeURIComponent(review.reviewId)}`, { method: 'PATCH', body: JSON.stringify(body) });
        if (current()) saved(updated, 'Your review was updated.');
      } else {
        const body: CreateReviewRequest = { rating, comment: text };
        const created = await apiClient<Review>(`/hotel-bookings/${encodeURIComponent(hotelBookingId)}/review`, { method: 'POST', body: JSON.stringify(body) });
        if (current()) saved(created, 'Thank you. Your review is published.');
      }
    } catch (error) {
      // An answer for the previous account is never shown to the next one.
      if (!current()) return;
      if (error instanceof ApiError && error.status === 400 && Object.keys(error.fields).length) {
        const server: FieldErrors = { rating: error.fields.rating?.[0], comment: error.fields.comment?.[0] };
        setErrors(server);
        focusError(server);
      } else if (error instanceof ApiError && error.status === 409 && /already has a review/i.test(error.message)) {
        // Written meanwhile (another tab): load that review of this reservation so it can be edited or deleted.
        const existing = await apiClient<Review>(`/hotel-bookings/${encodeURIComponent(hotelBookingId)}/review`).catch(() => null);
        if (!current()) return;
        if (existing) {
          setReview(existing);
          setMode('saved');
          setStatus('This stay already has your review. You can edit or delete it.');
        } else {
          setMode('already-reviewed');
        }
      } else if (error instanceof ApiError && error.status === 409 && /completed stay/i.test(error.message)) {
        setMode('not-eligible');
      } else {
        setFailure(friendly(error));
      }
    } finally {
      if (current()) {
        submitting.current = false;
        setBusy(false);
      }
    }
  }

  async function remove() {
    if (!review) return;
    const started = epoch.current;
    try {
      await apiClient<void>(`/reviews/${encodeURIComponent(review.reviewId)}`, { method: 'DELETE' });
    } catch (error) {
      if (epoch.current !== started) return;
      throw new Error(friendly(error));
    }
    if (epoch.current !== started) return;
    setReview(null);
    setRating(0);
    setComment('');
    setMode('new');
    setStatus('Your review was deleted. You can write a new one.');
    onSaved?.(null);
  }

  // Never draw state read for another account, not even for the one render before the effect above clears it.
  const notOwner = !sessionLoading && viewer !== ownerId;
  const switching = !sessionLoading && viewer !== account;
  if (notOwner || switching || mode === 'loading') {
    return (
      <section aria-labelledby={`${id}-heading`} className="grid gap-4 rounded-card border border-border bg-card p-5">
        <h2 id={`${id}-heading`} className="m-0">Your review of this stay</h2>
        {notOwner
          ? <p className="m-0 text-sm text-muted">This reservation is not in the account that is signed in now. Sign in as the traveler who stayed to see or change its review.</p>
          : <LoadingState label="Loading your review…" />}
      </section>
    );
  }

  return (
    <section aria-labelledby={`${id}-heading`} className="grid gap-4 rounded-card border border-border bg-card p-5">
      <h2 id={`${id}-heading`} className="m-0">Your review of this stay</h2>
      <p role="status" className="m-0 text-sm text-ink empty:hidden">{status}</p>

      {mode === 'not-eligible' && (
        <p className="m-0 text-sm text-muted">You can review this stay once it is completed, after the check-out date.</p>
      )}

      {mode === 'already-reviewed' && (
        <div className="grid gap-1 text-sm">
          <p className="m-0 font-semibold text-ink">You have already reviewed this stay.</p>
          <p className="m-0 text-muted">Each reservation has one review. You can see it with the hotel&apos;s reviews.</p>
        </div>
      )}

      {mode === 'saved' && review && (
        <div ref={resultRef} tabIndex={-1} className="grid gap-3 outline-none">
          <div className="flex flex-wrap items-center gap-3">
            <RatingStars rating={review.rating} size={18} />
            <span className="text-sm font-semibold text-ink">{review.rating} out of 5 · {ratingWords[review.rating]}</span>
          </div>
          {review.isHidden && <p className="m-0 text-sm text-muted">Hidden by a moderator. Only you can see this review.</p>}
          {review.comment ? <p className="m-0 whitespace-pre-line break-words text-body">{review.comment}</p> : <p className="m-0 text-sm text-muted">No written review.</p>}
          {failure && <ErrorAlert message={failure} />}
          <div className="flex flex-wrap gap-3">
            <Button variant="secondary" onClick={startEditing}>Edit review</Button>
            <ConfirmDialog
              triggerLabel="Delete review"
              title="Delete your review?"
              description="Your rating and text are removed from the hotel's reviews and its average. You can write a new review afterwards."
              confirmLabel="Yes, delete review"
              pendingLabel="Deleting…"
              cancelLabel="Keep review"
              onConfirm={remove}
            />
          </div>
        </div>
      )}

      {(mode === 'new' || mode === 'editing') && (
        <form noValidate onSubmit={submit} aria-busy={busy} className="grid gap-4">
          <fieldset disabled={busy} aria-describedby={errors.rating ? `${id}-rating-error` : undefined} className="m-0 grid gap-2 border-0 p-0">
            <legend className="mb-1 text-sm font-semibold text-ink">Your rating</legend>
            <div className="flex flex-wrap gap-2">
              {[1, 2, 3, 4, 5].map(value => (
                <label key={value} className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-control border px-3 text-sm ${rating === value ? 'border-primary bg-primary/10 font-semibold text-ink' : 'border-border text-body'}`}>
                  <input
                    ref={value === 1 ? firstStar : undefined}
                    type="radio"
                    name={`${id}-rating`}
                    value={value}
                    checked={rating === value}
                    aria-invalid={!!errors.rating}
                    onChange={() => { setRating(value); setErrors(current => ({ ...current, rating: undefined })); }}
                    className="size-4"
                  />
                  {value} {value === 1 ? 'star' : 'stars'}<span className="sr-only">, {ratingWords[value]}</span>
                </label>
              ))}
            </div>
            {errors.rating && <p id={`${id}-rating-error`} className="m-0 text-sm text-danger">{errors.rating}</p>}
          </fieldset>

          <div className="grid gap-2">
            <label htmlFor={`${id}-comment`} className="text-sm font-semibold text-ink">Your review (optional)</label>
            <textarea
              id={`${id}-comment`}
              ref={commentRef}
              value={comment}
              disabled={busy}
              rows={5}
              aria-invalid={!!errors.comment}
              aria-describedby={`${id}-count${errors.comment ? ` ${id}-comment-error` : ''}`}
              onChange={event => { setComment(event.target.value); setErrors(current => ({ ...current, comment: undefined })); }}
              className="min-h-28 w-full rounded-control border border-border bg-card p-3 text-base text-body aria-invalid:border-danger"
            />
            <p id={`${id}-count`} aria-live="polite" className={`m-0 text-sm ${comment.length > REVIEW_COMMENT_MAX_LENGTH ? 'text-danger' : 'text-muted'}`}>
              {comment.length} / {REVIEW_COMMENT_MAX_LENGTH} characters
            </p>
            {errors.comment && <p id={`${id}-comment-error`} className="m-0 text-sm text-danger">{errors.comment}</p>}
          </div>

          {failure && <ErrorAlert message={failure} />}
          <div className="flex flex-wrap gap-3">
            <Button type="submit" disabled={busy}>{busy ? 'Saving…' : mode === 'editing' ? 'Save changes' : 'Publish review'}</Button>
            {mode === 'editing' && <Button variant="secondary" disabled={busy} onClick={() => { setMode('saved'); setErrors({}); setFailure(''); }}>Cancel</Button>}
          </div>
        </form>
      )}
    </section>
  );
}
