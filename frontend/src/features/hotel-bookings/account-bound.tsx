'use client';

import { createContext, useCallback, useContext, useEffect, useRef, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { LoadingState } from '@/components/ui/loading-state';
import { useSession } from '@/features/auth/session-provider';

const StillOwner = createContext<() => boolean>(() => true);

/**
 * For actions on the page (a cancel quote or a cancellation): true while the account that owns the reservation is
 * still the one signed in. An answer that arrives after a switch is dropped.
 */
export function useStillOwner(): () => boolean {
  return useContext(StillOwner);
}

/**
 * /bookings/hotels/[id] is read on the server for the reservation's traveler (`ownerId`). Like ReviewList and
 * ReviewEditor, it follows the session: as soon as another account is signed in (or the traveler signs out, here or
 * in another tab), the previous traveler's reservation is hidden at once and the page is read again on the server for
 * the new account, which shows "Reservation not found" when it is not theirs (ACC-11) or sends a guest to sign in.
 */
export function AccountBound({ ownerId, children }: { ownerId: string; children: ReactNode }) {
  const { user, loading } = useSession();
  const router = useRouter();
  const confirmedOwner = !loading && user?.userId === ownerId;
  const current = useRef(confirmedOwner);

  useEffect(() => {
    current.current = confirmedOwner;
    if (!loading && !confirmedOwner) router.refresh();
  }, [confirmedOwner, loading, router]);

  const stillOwner = useCallback(() => current.current, []);

  if (!confirmedOwner) {
    return (
      <section className="stack" aria-labelledby="reservation-switching">
        <h1 id="reservation-switching" className="m-0">Hotel reservation</h1>
        <LoadingState label="Checking the signed-in account…" />
      </section>
    );
  }
  return <StillOwner.Provider value={stillOwner}>{children}</StillOwner.Provider>;
}
