'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { ErrorAlert } from '@/components/ui/error-alert';
import { useSession } from '@/features/auth/session-provider';
import { ApiError, apiClient } from '@/lib/api/client';
import { ensureMyHotel, useMyHotelSnapshot } from './my-hotel-store';

// backend/src/reviews/schemas/review.schema.ts REVIEW_REPLY_MAX_LENGTH.
const REPLY_MAX_LENGTH = 1000;

interface ReplyTarget {
  reviewId: string;
  hotelId: string;
  reply: { text: string; isOwn?: boolean } | null;
}

export interface ReviewReplyActionProps {
  review: ReplyTarget;
  /** Reloads the hosting ReviewList after a reply is saved or removed, e.g. ReviewActionContext.refresh. */
  onDone: () => void;
}

type Mode = 'idle' | 'editing';

function friendly(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return 'Your session has ended. Sign in again, then try again.';
    if (error.status === 403) {
      return error.message === 'You can only change your own reply'
        ? 'You can only edit or delete your own reply.'
        : 'You can only reply to reviews of your own hotel.';
    }
    if (error.status === 404) return 'This review is no longer available.';
    if (error.status === 409) return 'This review is hidden, or already has a reply.';
    if (error.status === 429) return 'Too many attempts. Please wait a moment.';
    if (error.status === 0) return error.message;
    return error.message;
  }
  return 'That did not work. Please try again.';
}

/**
 * HTL-26 (bonus): a HOTEL_MODERATOR's reply to one review, plugged into Osama's ReviewList via
 * `renderReviewAction={({ review, refresh }) => <ReviewReplyAction review={review} onDone={refresh} />}`. Renders
 * actions only to moderators assigned to the review's hotel. Existing replies can only be managed by their author.
 */
export function ReviewReplyAction({ review, onDone }: ReviewReplyActionProps) {
  const id = useId();
  const { user } = useSession();
  const myHotel = useMyHotelSnapshot();
  const userId = user?.role === 'HOTEL_MODERATOR' ? user.userId : undefined;

  useEffect(() => { if (userId) ensureMyHotel(userId); }, [userId]);

  const [mode, setMode] = useState<Mode>('idle');
  const [text, setText] = useState(review.reply?.text ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const mine = !!userId && myHotel.userId === userId && myHotel.status === 'ready' && myHotel.hotelId === review.hotelId;
  if (!mine || (review.reply && review.reply.isOwn !== true)) return null;

  function startEditing() {
    setText(review.reply?.text ?? '');
    setError('');
    setMode('editing');
    requestAnimationFrame(() => textareaRef.current?.focus());
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = text.trim();
    if (!trimmed) { setError('Reply is required.'); return; }
    if (trimmed.length > REPLY_MAX_LENGTH) { setError(`Keep your reply to ${REPLY_MAX_LENGTH} characters or fewer.`); return; }
    setBusy(true);
    setError('');
    try {
      const method = review.reply ? 'PATCH' : 'POST';
      await apiClient(`/reviews/${encodeURIComponent(review.reviewId)}/reply`, { method, body: JSON.stringify({ text: trimmed }) });
      setMode('idle');
      onDone();
    } catch (cause) {
      setError(friendly(cause));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    try {
      await apiClient<void>(`/reviews/${encodeURIComponent(review.reviewId)}/reply`, { method: 'DELETE' });
    } catch (cause) {
      throw new Error(friendly(cause));
    }
    onDone();
  }

  if (mode === 'editing') {
    return (
      <form onSubmit={submit} noValidate aria-busy={busy} className="grid w-full gap-2">
        <label htmlFor={`${id}-reply`} className="text-sm font-semibold text-ink">
          {review.reply ? 'Edit your reply' : 'Reply as the hotel'}
        </label>
        <textarea
          id={`${id}-reply`}
          ref={textareaRef}
          value={text}
          disabled={busy}
          rows={3}
          aria-invalid={!!error}
          aria-describedby={`${id}-count`}
          onChange={event => { setText(event.target.value); setError(''); }}
          className="min-h-20 w-full rounded-control border border-border bg-card p-3 text-base text-body aria-invalid:border-danger"
        />
        <p id={`${id}-count`} aria-live="polite" className={`m-0 text-sm ${text.trim().length > REPLY_MAX_LENGTH ? 'text-danger' : 'text-muted'}`}>
          {text.trim().length} / {REPLY_MAX_LENGTH} characters
        </p>
        {error && <ErrorAlert message={error} />}
        <div className="flex flex-wrap gap-3">
          <Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save reply'}</Button>
          <Button type="button" variant="secondary" disabled={busy} onClick={() => { setMode('idle'); setError(''); }}>Cancel</Button>
        </div>
      </form>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button variant="secondary" onClick={startEditing}>{review.reply ? 'Edit reply' : 'Reply as the hotel'}</Button>
      {review.reply && (
        <ConfirmDialog
          triggerLabel="Delete reply"
          title="Delete this reply?"
          description="Your response is removed from this review. You can reply again afterwards."
          confirmLabel="Yes, delete reply"
          pendingLabel="Deleting…"
          cancelLabel="Keep reply"
          onConfirm={remove}
        />
      )}
    </div>
  );
}
