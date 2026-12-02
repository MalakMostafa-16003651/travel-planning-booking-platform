'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { RequireSession } from '@/features/auth/require-session';
import { useSession } from '@/features/auth/session-provider';

export function PostEditorSession({ ownerId, children }: { ownerId: string; children: ReactNode }) {
  const { user } = useSession();

  return (
    <RequireSession role="USER">
      {user?.userId === ownerId ? children : (
        <div className="stack">
          <h1>Your account changed</h1>
          <p>Open your own posts to continue writing.</p>
          <Link href="/blog/mine">Go to your posts</Link>
        </div>
      )}
    </RequireSession>
  );
}
