'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { ErrorAlert } from '@/components/ui/error-alert';
import { ApiError, apiClient } from '@/lib/api/client';
import { useStillOwner } from './account-bound';
import { count, money } from './format';
import type { HotelBooking, HotelCancellationQuote } from './types';

/** The backend's answers when the quote token is too old or no longer matches (HTL-21). */
function isStaleQuote(error: unknown): boolean {
  return error instanceof ApiError && error.status === 409 && /quote/i.test(error.message);
}

function friendly(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return 'Your session has ended. Sign in again, then come back to this reservation.';
    if (error.status === 404) return 'This reservation is no longer in your account.';
    if (error.status === 429) return 'Too many attempts. Please wait a minute and try again.';
    if (error.status === 0 || error.status === 409) return error.message;
  }
  return fallback;
}

/**
 * HTL-21: cancel the WHOLE reservation (every room) before check-in. The refund comes from the server's quote,
 * which is confirmed once with its token. There is no partial cancellation. A stale quote is replaced by a fresh one
 * and the traveler confirms the new amount.
 */
export function CancelReservation({ hotelBookingId, roomCount }: { hotelBookingId: string; roomCount: number }) {
  const router = useRouter();
  /** False once another account is signed in: a late quote or cancellation answer for the old one is dropped. */
  const stillOwner = useStillOwner();
  const [quote, setQuote] = useState<HotelCancellationQuote | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const result = useRef<HTMLDivElement>(null);
  const cancelling = useRef(false);

  async function fetchQuote(): Promise<HotelCancellationQuote> {
    return apiClient<HotelCancellationQuote>(`/hotel-bookings/${encodeURIComponent(hotelBookingId)}/cancellation-quote`);
  }

  async function loadQuote() {
    setLoading(true);
    setError('');
    setNotice('');
    try {
      const fresh = await fetchQuote();
      if (!stillOwner()) return;
      setQuote(fresh);
      requestAnimationFrame(() => result.current?.focus());
    } catch (cause) {
      if (!stillOwner()) return;
      setError(friendly(cause, 'Your refund could not be checked. Please try again.'));
      // Check-in may have arrived or the reservation changed meanwhile; show the server's current state.
      if (cause instanceof ApiError && cause.status === 409) router.refresh();
    } finally {
      if (stillOwner()) setLoading(false);
    }
  }

  async function cancel() {
    if (!quote || cancelling.current) return;
    cancelling.current = true;
    try {
      await apiClient<HotelBooking>(`/hotel-bookings/${encodeURIComponent(hotelBookingId)}/cancel`, {
        method: 'POST', body: JSON.stringify({ confirmed: true, quoteToken: quote.quoteToken }),
      });
      if (!stillOwner()) return;
      router.refresh();
    } catch (cause) {
      if (!stillOwner()) return;
      if (isStaleQuote(cause)) {
        // Never cancel at an amount the traveler has not seen: show the fresh quote and ask again.
        const fresh = await fetchQuote().catch(() => null);
        if (!stillOwner()) return;
        setQuote(fresh);
        setNotice(fresh
          ? 'Your refund quote had expired, so we checked it again. Read the current refund and confirm again if you still want to cancel.'
          : 'Your refund quote had expired. Check your refund again before cancelling.');
        throw new Error('The refund quote expired. Nothing was cancelled. Check the current refund and confirm again.');
      }
      if (cause instanceof ApiError && (cause.status === 0 || cause.status >= 500)) {
        // A lost answer is not proof that nothing changed: the cancellation may have committed. Read the server.
        const current = await apiClient<HotelBooking>(`/hotel-bookings/${encodeURIComponent(hotelBookingId)}`).catch(() => null);
        if (!stillOwner()) return;
        router.refresh();
        if (current?.status === 'CANCELLED') return; // It went through; the page now shows the cancellation and refund.
        throw new Error(current
          ? `We did not get an answer, so we checked: your reservation is still ${current.status === 'CONFIRMED' ? 'confirmed' : current.status.toLowerCase()}. You can try again.`
          : 'We did not get an answer and could not check the reservation. Reload this page to see its current status before trying again.');
      }
      if (cause instanceof ApiError && cause.status === 409) router.refresh();
      throw new Error(friendly(cause, 'The reservation could not be cancelled. Please try again.'));
    } finally {
      cancelling.current = false;
    }
  }

  const rooms = roomCount > 1 ? `all ${count(roomCount, 'room')}` : 'the room';
  return (
    <section aria-labelledby="cancel-heading" className="grid gap-4">
      <div>
        <h2 id="cancel-heading" className="m-0">Cancel this reservation</h2>
        <p className="m-0 mt-2 text-sm text-muted">
          You can cancel before the check-in date. The whole reservation is cancelled together ({rooms}); single rooms cannot be cancelled. Check your refund before you decide.
        </p>
      </div>
      {error && <ErrorAlert title="We couldn’t check your refund" message={error} />}
      {notice && <p role="status" className="m-0 rounded-control border border-sand bg-sand/20 p-3 text-sm text-ink">{notice}</p>}
      {quote && (
        <div ref={result} tabIndex={-1} role="status" className="grid gap-3 rounded-control border border-border bg-canvas p-4 outline-none">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <span className="text-sm text-body">Your refund if you cancel now</span>
            <span className="font-heading text-2xl font-bold tabular-nums text-ink">{money(quote.refundAmount, quote.currency)}</span>
          </div>
          <p className="m-0 text-sm text-muted">
            {quote.refundPercentage}% of {money(quote.totalPrice, quote.currency)}, with {count(quote.daysBeforeCheckIn, 'day')} before check-in.
            {' '}This quote is valid for 5 minutes.
          </p>
        </div>
      )}
      <div className="flex flex-wrap gap-3">
        {quote ? (
          <>
            <ConfirmDialog
              triggerLabel="Cancel reservation"
              title="Cancel the whole reservation?"
              description={quote.refundAmount > 0
                ? `You get ${money(quote.refundAmount, quote.currency)} back to your original payment method. ${roomCount > 1 ? 'Every room is' : 'The room is'} released and this cannot be undone.`
                : `You get no refund. ${roomCount > 1 ? 'Every room is' : 'The room is'} released and this cannot be undone.`}
              confirmLabel="Yes, cancel reservation"
              pendingLabel="Cancelling…"
              cancelLabel="Keep reservation"
              onConfirm={cancel}
            />
            <Button variant="secondary" onClick={() => { setQuote(null); setNotice(''); }}>Keep reservation</Button>
          </>
        ) : (
          <Button variant="secondary" disabled={loading} onClick={() => void loadQuote()}>{loading ? 'Checking…' : 'Check my refund'}</Button>
        )}
      </div>
    </section>
  );
}
