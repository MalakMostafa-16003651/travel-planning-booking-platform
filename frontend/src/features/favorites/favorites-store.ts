'use client';

import { useSyncExternalStore } from 'react';
import { apiClient } from '@/lib/api/client';
import { targetKey, targetOf, type FavoritePage, type FavoriteTarget } from './types';

/**
 * Which targets the signed-in traveler has saved, shared by every FavoriteButton on the page.
 *
 * The favorites API has no "is this target saved?" read and no type filter: GET /api/favorites returns the traveler's
 * saved references, 10 per page. So the store reads those real server pages once per account (at most MAX_PAGES),
 * keeps target -> favoriteId, and updates itself after each add or remove instead of re-reading for every button.
 */
const MAX_PAGES = 20;

export interface FavoritesSnapshot {
  status: 'idle' | 'loading' | 'ready' | 'error';
  userId?: string;
  /** targetKey -> favoriteId */
  saved: ReadonlyMap<string, string>;
  /** More than MAX_PAGES pages: a target saved further back reads as not saved until a 409 corrects it. */
  truncated: boolean;
}

const empty: FavoritesSnapshot = { status: 'idle', saved: new Map(), truncated: false };
let snapshot: FavoritesSnapshot = empty;
let loading: Promise<void> | null = null;
let generation = 0;
const listeners = new Set<() => void>();

function publish(next: FavoritesSnapshot) {
  snapshot = next;
  listeners.forEach(listener => listener());
}

async function readAll(userId: string, run: number) {
  const saved = new Map<string, string>();
  let truncated = false;
  for (let page = 1; ; page += 1) {
    const result = await apiClient<FavoritePage>(`/favorites?page=${page}`);
    for (const favorite of result.items) {
      const target = targetOf(favorite);
      if (target) saved.set(targetKey(target), favorite.favoriteId);
    }
    if (page >= result.totalPages) break;
    if (page >= MAX_PAGES) { truncated = true; break; }
  }
  if (run === generation) publish({ status: 'ready', userId, saved, truncated });
}

/** Loads the account's saved targets once; a different account starts again (no data crosses accounts). */
export function ensureFavorites(userId: string): void {
  if (snapshot.userId === userId && (snapshot.status === 'ready' || snapshot.status === 'loading')) return;
  reloadFavorites(userId);
}

export function reloadFavorites(userId: string): void {
  const run = ++generation;
  publish({ status: 'loading', userId, saved: snapshot.userId === userId ? snapshot.saved : new Map(), truncated: false });
  loading = readAll(userId, run).catch(() => {
    if (run === generation) publish({ status: 'error', userId, saved: new Map(), truncated: false });
  }).finally(() => { if (run === generation) loading = null; });
}

/** Forget everything, for example when the session ends. */
export function clearFavorites(): void {
  generation += 1;
  loading = null;
  publish(empty);
}

export function markSaved(target: FavoriteTarget, favoriteId: string): void {
  const saved = new Map(snapshot.saved);
  saved.set(targetKey(target), favoriteId);
  publish({ ...snapshot, saved });
}

export function markRemoved(target: FavoriteTarget): void {
  const saved = new Map(snapshot.saved);
  saved.delete(targetKey(target));
  publish({ ...snapshot, saved });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useFavoritesSnapshot(): FavoritesSnapshot {
  return useSyncExternalStore(subscribe, () => snapshot, () => empty);
}
