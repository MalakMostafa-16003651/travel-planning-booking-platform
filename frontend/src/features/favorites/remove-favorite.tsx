'use client';

import { useRouter } from 'next/navigation';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { ApiError, apiClient } from '@/lib/api/client';
import { markRemoved } from './favorites-store';
import type { FavoriteTarget } from './types';

/** Removes one saved reference (DELETE /api/favorites/:favoriteId). The hotel or itinerary itself is never changed. */
export function RemoveFavorite({ favoriteId, target, name }: { favoriteId: string; target: FavoriteTarget | null; name: string }) {
  const router = useRouter();

  async function remove() {
    try {
      await apiClient<void>(`/favorites/${encodeURIComponent(favoriteId)}`, { method: 'DELETE' });
    } catch (error) {
      // Already gone (another tab): the list is simply out of date.
      if (!(error instanceof ApiError && error.status === 404)) {
        throw new Error(error instanceof ApiError && error.status === 401
          ? 'Your session has ended. Sign in again, then try again.'
          : 'It could not be removed. Please try again.');
      }
    }
    if (target) markRemoved(target);
    router.refresh();
  }

  return (
    <ConfirmDialog
      triggerLabel="Remove"
      title="Remove from favourites?"
      description={`${name} will no longer be in your favourites. You can save it again later if it is still available.`}
      confirmLabel="Yes, remove"
      pendingLabel="Removing…"
      cancelLabel="Keep it"
      onConfirm={remove}
    />
  );
}
