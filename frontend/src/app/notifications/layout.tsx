import type { ReactNode } from 'react';
import { InboxOwnerGuard } from '@/features/notifications/inbox-owner-guard';
import { getServerSession } from '@/lib/api/server-session';

// The inbox is private to the account that loaded it. The guard hides it and re-renders on the
// server when the signed-in account changes in this browser (see inbox-owner-guard.tsx).
// A guest gets no guard here; the page itself sends guests to sign in.
export default async function NotificationsLayout({ children }: { children: ReactNode }) {
  const viewer = await getServerSession();
  return viewer ? <InboxOwnerGuard ownerId={viewer.userId}>{children}</InboxOwnerGuard> : children;
}
