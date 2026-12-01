import type { ReactNode } from 'react';
import { AdminOwnerGuard } from '@/features/admin/admin-owner-guard';
import { getServerSession } from '@/lib/api/server-session';

// Admin pages show private data and actions for the account that loaded them. The guard hides the
// page and re-renders it on the server when the signed-in account changes in this browser (see
// admin-owner-guard.tsx). A guest gets no guard here; each page sends guests to sign in.
export default async function AdminLayout({ children }: { children: ReactNode }) {
  const viewer = await getServerSession();
  return viewer ? <AdminOwnerGuard ownerId={viewer.userId}>{children}</AdminOwnerGuard> : children;
}
