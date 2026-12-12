'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useSession } from '@/features/auth/session-provider';

/**
 * The ISR post page shows published, visible posts only. A signed-in author may be looking for their own draft
 * or hidden post, which lives at /blog/[id]/preview (dynamic, read with their session).
 */
export default function PostNotFound() {
  const pathname = usePathname();
  const { user } = useSession();
  const preview = user && pathname && !pathname.endsWith('/preview') ? `${pathname.replace(/\/$/u, '')}/preview` : null;
  return (
    <section className="auth-shell stack">
      <h1>Page not found</h1>
      <p>This page is not available. A story can be a draft, hidden by a moderator, or deleted.</p>
      {preview && <p>If you wrote it, <Link href={preview}>open your preview</Link>.</p>}
      <Link href="/blog">All stories</Link>
    </section>
  );
}
