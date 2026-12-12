import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { loginHref } from '@/config/routes';
import { LoadFailed } from '@/features/blog/page-states';
import { PostArticle } from '@/features/blog/post-article';
import { loadPost } from '@/features/blog/server';

// Rendering: dynamic SSR (Blog drafts). Read per request with the viewer's own cookies and never cached: the
// author sees their draft or hidden post, an admin sees a hidden post (GEN-10). Never indexed.
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Post preview', robots: { index: false, follow: false } };

type Props = { params: Promise<{ id: string }> };

export default async function PostPreviewPage({ params }: Props) {
  const { id } = await params;
  const here = `/blog/${encodeURIComponent(id)}/preview`;
  const result = await loadPost(id);
  if (result.kind === 'unauthenticated') redirect(loginHref(here));
  if (result.kind === 'not-found' || result.kind === 'forbidden') notFound();
  if (result.kind === 'error') return <LoadFailed message={result.message} retryHref={here} />;
  return <PostArticle post={result.data} />;
}
