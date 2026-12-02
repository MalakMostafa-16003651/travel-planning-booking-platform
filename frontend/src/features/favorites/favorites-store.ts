'use client';

import { useSyncExternalStore } from 'react';
import { apiClient } from '@/lib/api/client';
import { targetKey, targetOf, type Favorite, type FavoritePage, type FavoriteTarget } from './types';

/**
 * Which targets the signed-in traveler has saved, shared by every FavoriteButton on the page.
 *
 * The favorites API has no "is this target saved?" read and no type filter: GET /api/favorites returns the traveler's
 * saved references, 10 per page, newest first. So the store reads the first FIRST_PAGES real server pages once per
 * account and keeps target -> favoriteId. When there are more, a button whose target is not among them asks the store
 * to read the remaining pages (once, shared by every button), so an item saved long ago still shows as saved.
 *
 * Everything is tagged with the account it was read for: a page whose items belong to another user, or an answer
 * that arrives after an account switch, is never published.
 */
const FIRST_PAGES = 20;

export interface FavoritesSnapshot {
  status: 'idle' | 'loading' | 'ready' | 'error';
  userId?: string;
  /** targetKey -> favoriteId */
  saved: ReadonlyMap<string, string>;
  /** Every server page has been read, so a target missing from `saved` is really not saved. */
  complete: boolean;
}

const empty: FavoritesSnapshot = { status: 'idle', saved: new Map(), complete: false };
let snapshot: FavoritesSnapshot = empty;
let generation = 0;
/** The next server page to read for the account in `snapshot`, while it is not complete. */
let nextPage = 1;
let continuing = false;
/** Removed while the remaining pages were being read: not brought back by a page read before the removal. */
const removedMeanwhile = new Set<string>();
const listeners = new Set<() => void>();

function publish(next: FavoritesSnapshot) {
  snapshot = next;
  listeners.forEach(listener => listener());
}

class OtherAccount extends Error {}

/** Reads pages [from, to] (or to the end); stops early if the account changed meanwhile. */
async function readPages(userId: string, run: number, from: number, to: number) {
  const found = new Map<string, string>();
  let page = from;
  let last = false;
  for (; page <= to; page += 1) {
    const result = await apiClient<FavoritePage>(`/favorites?page=${page}`);
    if (run !== generation) return null;
    if (result.items.some((favorite: Favorite) => favorite.userId !== userId)) throw new OtherAccount();
    for (const favorite of result.items) {
      const target = targetOf(favorite);
      if (target) found.set(targetKey(target), favorite.favoriteId);
    }
    if (page >= result.totalPages) { last = true; break; }
  }
  // When the loop ran out, `page` is already the first page not read.
  return { found, last, next: page };
}

/** Loads the account's saved targets once; a different account starts again (no data crosses accounts). */
export function ensureFavorites(userId: string): void {
  if (snapshot.userId === userId && (snapshot.status === 'ready' || snapshot.status === 'loading')) return;
  reloadFavorites(userId);
}

export function reloadFavorites(userId: string): void {
  const run = ++generation;
  continuing = false;
  nextPage = 1;
  removedMeanwhile.clear();
  publish({ status: 'loading', userId, saved: snapshot.userId === userId ? snapshot.saved : new Map(), complete: false });
  readPages(userId, run, 1, FIRST_PAGES).then(read => {
    if (!read || run !== generation) return;
    nextPage = read.next;
    publish({ status: 'ready', userId, saved: read.found, complete: read.last });
  }).catch(() => {
    if (run === generation) publish({ status: 'error', userId, saved: new Map(), complete: false });
  });
}

/**
 * Reads the pages after the first FIRST_PAGES for this account, once, so a button can tell whether a target saved
 * long ago is saved. Saves and removals made meanwhile are kept.
 */
export function ensureComplete(userId: string): void {
  if (continuing || snapshot.userId !== userId || snapshot.status !== 'ready' || snapshot.complete) return;
  continuing = true;
  const run = generation;
  readPages(userId, run, nextPage, Number.MAX_SAFE_INTEGER).then(read => {
    if (!read || run !== generation) return;
    const saved = new Map(read.found);
    snapshot.saved.forEach((favoriteId, key) => saved.set(key, favoriteId));
    removedMeanwhile.forEach(key => saved.delete(key));
    removedMeanwhile.clear();
    publish({ ...snapshot, saved, complete: true });
  }).catch(() => {
    if (run === generation) publish({ status: 'error', userId, saved: new Map(), complete: false });
  }).finally(() => { if (run === generation) continuing = false; });
}

/** Forget everything, for example when the session ends. */
export function clearFavorites(): void {
  generation += 1;
  continuing = false;
  nextPage = 1;
  removedMeanwhile.clear();
  publish(empty);
}

/** Records a save made by `userId`; ignored if the store now holds another account (a late answer after a switch). */
export function markSaved(userId: string, target: FavoriteTarget, favoriteId: string): void {
  if (snapshot.userId !== userId) return;
  const saved = new Map(snapshot.saved);
  saved.set(targetKey(target), favoriteId);
  removedMeanwhile.delete(targetKey(target));
  publish({ ...snapshot, saved });
}

/** Records a removal made by `userId`; ignored if the store now holds another account. */
export function markRemoved(userId: string, target: FavoriteTarget): void {
  if (snapshot.userId !== userId) return;
  const saved = new Map(snapshot.saved);
  saved.delete(targetKey(target));
  if (continuing) removedMeanwhile.add(targetKey(target));
  publish({ ...snapshot, saved });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useFavoritesSnapshot(): FavoritesSnapshot {
  return useSyncExternalStore(subscribe, () => snapshot, () => empty);
}
