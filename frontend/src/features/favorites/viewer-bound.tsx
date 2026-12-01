'use client';

import { useEffect, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { LoadingState } from '@/components/ui/loading-state';
import { useSession } from '@/features/auth/session-provider';

/**
 * /favorites is read on the server for one traveler (`ownerId`). If the signed-in account changes while the page is
 * open (sign-in, sign-out or a switch in another tab), the previous traveler's saved items are hidden at once and the
 * page is read again on the server for the new account (a guest is sent to sign in, another role sees "Access denied").
 */
export function ViewerBound({ ownerId, children }: { ownerId: string; children: ReactNode }) {
  const { user, loading } = useSession();
  const router = useRouter();
  const stale = !loading && (user?.userId ?? null) !== ownerId;

  useEffect(() => {
    if (stale) router.refresh();
  }, [stale, router]);

  return stale ? <LoadingState label="Loading your favourites…" /> : <>{children}</>;
}
