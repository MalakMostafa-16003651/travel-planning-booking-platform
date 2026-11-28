'use client';

import { useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { LoadingState } from '@/components/ui/loading-state';
import { useSession } from '@/features/auth/session-provider';

/**
 * The inbox is rendered on the server for the account that loaded it (ownerId). If the browser's
 * session changes to another account (for example after a sign-in in a second tab, noticed when this
 * tab regains focus), the previous person's notifications and buttons are hidden at once and the page
 * is re-rendered on the server with the new cookies. A sign-out re-renders too, which sends the
 * visitor to sign in.
 */
export function InboxOwnerGuard({ ownerId, children }: { ownerId: string; children: ReactNode }) {
  const { user, loading } = useSession();
  const router = useRouter();
  const changed = !loading && user?.userId !== ownerId;

  useEffect(() => {
    if (changed) router.refresh();
  }, [changed, router]);

  if (changed) return <LoadingState label="Loading your notifications…" />;
  return children;
}
