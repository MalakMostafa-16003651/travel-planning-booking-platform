import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { LoadFailed } from '@/features/blog/page-states';
import { loadPost } from '@/features/blog/server';
import type { PostDetail } from '@/features/blog/types';

// Rendering: dynamic, read with the viewer's cookies and never cached (no ISR). The same URL serves an author
// their own draft or hidden post and carries the viewer's own like; a cached copy could leak those to others,
// and a post hidden by a moderator must disappear on the next request. See docs/m2/BLOG.md.
export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ id: string }> };

const isPublic = (post: PostDetail) => post.status === 'PUBLISHED' && !post.isHidden;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const result = await loadPost(id);
  if (result.kind !== 'ok') return { title: 'Post not found', robots: { index: false } };
  const post = result.data;
  return {
    title: post.title,
    description: post.content.slice(0, 160).replace(/\s+/gu, ' ').trim(),
    // Drafts and hidden posts are only ever seen by their author or an admin: never index them.
    robots: isPublic(post) ? undefined : { index: false, follow: false },
    openGraph: isPublic(post) ? { title: post.title, type: 'article', publishedTime: post.publishedAt, authors: [post.author.name] } : undefined,
  };
}

export default async function PostPage({ params }: Props) {
  const { id } = await params;
  const result = await loadPost(id);
  if (result.kind === 'not-found' || result.kind === 'unauthenticated' || result.kind === 'forbidden') notFound();
  if (result.kind === 'error') return <LoadFailed message={result.message} retryHref={`/blog/${encodeURIComponent(id)}`} />;
  return <PostView post={result.data} />;
}

import { PostView } from '@/features/blog/post-view';
