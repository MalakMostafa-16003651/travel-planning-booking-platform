'use client';

import { useSyncExternalStore } from 'react';
import { ApiError, apiClient } from '@/lib/api/client';

/**
 * Which hotel (if any) the signed-in HOTEL_MODERATOR is assigned to, shared by every ReviewReplyAction on a page
 * so GET /api/hotels/me is read once per account, not once per review row.
 */
export interface MyHotelSnapshot {
  status: 'idle' | 'loading' | 'ready' | 'none' | 'error';
  userId?: string;
  hotelId?: string;
}

const empty: MyHotelSnapshot = { status: 'idle' };
let snapshot: MyHotelSnapshot = empty;
let generation = 0;
const listeners = new Set<() => void>();

function publish(next: MyHotelSnapshot) {
  snapshot = next;
  listeners.forEach(listener => listener());
}

/** Loads the moderator's assigned hotel once; a different account starts again. */
export function ensureMyHotel(userId: string): void {
  if (snapshot.userId === userId && snapshot.status !== 'idle') return;
  const run = ++generation;
  publish({ status: 'loading', userId });
  apiClient<{ _id: string }>('/hotels/me')
    .then(hotel => { if (run === generation) publish({ status: 'ready', userId, hotelId: hotel._id }); })
    .catch((error: unknown) => {
      if (run !== generation) return;
      // No hotel assigned (or role changed underneath us): treated the same as "not this hotel".
      if (error instanceof ApiError && (error.status === 403 || error.status === 404)) publish({ status: 'none', userId });
      else publish({ status: 'error', userId });
    });
}

/** Forget everything, for example when the session ends. */
export function clearMyHotel(): void {
  generation += 1;
  publish(empty);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useMyHotelSnapshot(): MyHotelSnapshot {
  return useSyncExternalStore(subscribe, () => snapshot, () => empty);
}
