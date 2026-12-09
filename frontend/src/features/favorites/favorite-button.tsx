'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Heart } from 'lucide-react';
import { loginHref } from '@/config/routes';
import { useSession } from '@/features/auth/session-provider';
import { ApiError, apiClient } from '@/lib/api/client';
import { clearFavorites, ensureComplete, ensureFavorites, markRemoved, markSaved, reloadFavorites, useFavoritesSnapshot } from './favorites-store';
import { targetKey, type CreateFavoriteRequest, type Favorite, type FavoriteTarget } from './types';

export interface FavoriteButtonProps {
  target: FavoriteTarget;
  /** Called after a successful add (true) or remove (false), for example to refresh a list. */
  onChanged?: (saved: boolean) => void;
  /** What is being saved, for the accessible name, e.g. the hotel name: "Save Nile View to favourites". */
  name?: string;
}

/**
 * BON-02: save or remove a hotel or a public itinerary. Travelers only (the API is USER-only): guests are sent to
 * sign in and come back to the same page; other roles see nothing. The pressed state comes from the traveler's real
 * saved list, and a click runs one request at a time.
 */
export function FavoriteButton({ target, onChanged, name }: FavoriteButtonProps) {
  const { user, loading, refresh } = useSession();
  const router = useRouter();
  const favorites = useFavoritesSnapshot();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const running = useRef(false);
  const userId = user?.role === 'USER' ? user.userId : undefined;
  /** The account signed in now, read after each request: an answer for a previous account is dropped. */
  const viewer = useRef(userId);
  const key = targetKey(target);

  useEffect(() => {
    viewer.current = userId;
    setNote('');
    if (userId) ensureFavorites(userId);
    else if (!loading) clearFavorites();
  }, [userId, loading]);

  const ready = !!userId && favorites.userId === userId && favorites.status === 'ready';
  const listed = ready && favorites.saved.has(key);
  // Not among the first saved pages and more exist: read the rest before saying "not saved".
  const needsRest = ready && !listed && !favorites.complete;
  useEffect(() => {
    if (needsRest && userId) ensureComplete(userId);
  }, [needsRest, userId]);

  if (user && user.role !== 'USER') return null;

  const known = ready && (listed || favorites.complete);
  const favoriteId = known ? favorites.saved.get(key) : undefined;
  const pressed = !!favoriteId;
  const thing = name ?? (target.type === 'hotel' ? 'this hotel' : 'this itinerary');

  async function toggle() {
    if (running.current) return;
    if (!userId) {
      // Read at click time, so mounting the button never needs a Suspense boundary for useSearchParams.
      const here = `${window.location.pathname}${window.location.search}`;
      router.push(loginHref(here));
      return;
    }
    if (!known) return;
    const by = userId;
    const current = () => viewer.current === by;
    running.current = true;
    setBusy(true);
    setNote('');
    try {
      if (favoriteId) {
        await apiClient<void>(`/favorites/${encodeURIComponent(favoriteId)}`, { method: 'DELETE' });
        markRemoved(by, target);
        if (!current()) return;
        setNote('Removed from your favourites.');
        onChanged?.(false);
      } else {
        const body: CreateFavoriteRequest = target.type === 'hotel' ? { hotelId: target.id } : { itineraryId: target.id };
        // The API proxy checks this against the session cookies that authorize the write (as for hotel holds and
        // blog posts): if the browser's account already changed, the save is refused, never made for the other account.
        const created = await apiClient<Favorite>('/favorites', { method: 'POST', body: JSON.stringify(body), headers: { 'X-Expected-User-Id': by } });
        if (created.userId === by) markSaved(by, target, created.favoriteId);
        if (!current()) return;
        setNote('Saved to your favourites.');
        onChanged?.(true);
      }
    } catch (error) {
      // An answer for the previous account is never shown to, or stored for, the next one.
      if (!current()) return;
      if (error instanceof ApiError && error.status === 409 && /account changed/i.test(error.message)) {
        // Refused by the proxy: another account is signed in now. Read the session so the button follows it.
        setNote('Your account changed in another tab. Nothing was saved.');
        void refresh();
      } else if (error instanceof ApiError && (error.status === 409 || (error.status === 404 && favoriteId))) {
        // Saved or removed elsewhere (another tab, an older page): read the real state again.
        reloadFavorites(by);
        setNote(error.status === 409 ? 'Already in your favourites.' : 'It was already removed.');
      } else if (error instanceof ApiError && error.status === 404) {
        setNote(`${target.type === 'hotel' ? 'This hotel' : 'This itinerary'} is no longer available to save.`);
      } else if (error instanceof ApiError && error.status === 401) {
        setNote('Your session has ended. Sign in again to save favourites.');
      } else if (error instanceof ApiError && error.status === 429) {
        setNote('Too many attempts. Please wait a moment.');
      } else {
        setNote('That did not work. Please try again.');
      }
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  const label = pressed ? 'Saved' : 'Save';
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        aria-pressed={userId ? pressed : undefined}
        aria-label={`${pressed ? 'Saved:' : 'Save'} ${thing}${pressed ? ' (in your favourites; press to remove)' : ' to favourites'}`}
        aria-busy={busy || (!!userId && !known)}
        disabled={busy || loading || (!!userId && !known && favorites.status !== 'error')}
        onClick={() => void toggle()}
        className={`inline-flex min-h-11 items-center gap-2 rounded-control border px-3 text-sm font-semibold transition-colors duration-200 disabled:cursor-not-allowed disabled:opacity-60 ${pressed ? 'border-primary bg-primary/10 text-ink' : 'border-border bg-card text-ink hover:border-primary'}`}
      >
        <Heart size={16} aria-hidden="true" fill={pressed ? 'currentColor' : 'none'} className={pressed ? 'text-primary' : 'text-muted'} />
        {label}
      </button>
      {favorites.status === 'error' && userId && favorites.userId === userId && (
        <button type="button" className="text-sm underline" onClick={() => reloadFavorites(userId)}>Retry loading favourites</button>
      )}
      <span role="status" className="text-sm text-muted empty:hidden">{note}</span>
    </span>
  );
}
