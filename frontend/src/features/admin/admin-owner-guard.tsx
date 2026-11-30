'use client';

import { useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { LoadingState } from '@/components/ui/loading-state';
import { useSession } from '@/features/auth/session-provider';

/**
 * Every /admin page is rendered on the server for the account that loaded it (ownerId). If the
 * browser's session changes to another account (for example a sign-in in a second tab, noticed when
 * this tab regains focus), the loaded page, its data and every action button are hidden at once and
 * the page is re-rendered on the server with the new cookies: a traveler then sees "Access denied",
 * another admin sees their own view, and a signed-out visitor is sent to sign in. Same pattern as
 * the notifications inbox (InboxOwnerGuard). The backend's role check stays the real protection.
 */
export function AdminOwnerGuard({ ownerId, children }: { ownerId: string; children: ReactNode }) {
  const { user, loading } = useSession();
  const router = useRouter();
  const changed = !loading && user?.userId !== ownerId;

  useEffect(() => {
    if (changed) router.refresh();
  }, [changed, router]);

  if (changed) return <LoadingState label="Checking your access…" />;
  return children;
}
