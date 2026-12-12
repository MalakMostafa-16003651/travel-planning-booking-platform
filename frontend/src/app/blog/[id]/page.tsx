import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { LoadFailed } from '@/features/blog/page-states';
import { PostArticle } from '@/features/blog/post-article';
import { latestPostIds, loadPublicPost } from '@/features/blog/server';

// Rendering: ISR (Incremental Static Regeneration). A published post is the same for every reader and is read
// far more often than it changes, so it is rendered once and served from the cache, which is fast and fully
// crawlable. The newest posts are prerendered at build time; any other post is rendered on its first visit and
// then cached. Freshness: the /api proxy expires the cache on every content write (publish, edit, like, comment,
// moderator hide, delete, author deactivation), and the page also regenerates at most every 5 minutes.
// Only anonymous data is cached: likes, owner actions and comment actions are Client Components that read the
// viewer's session in the browser. Drafts and hidden posts are never cached here; their author opens them at
// /blog/[id]/preview (dynamic SSR). See docs/m2/RENDERING.md.
export const revalidate = 300; // = PUBLIC_REVALIDATE_SECONDS (route segment config must be a literal)
export const dynamicParams = true;

type Props = { params: Promise<{ id: string }> };

export async function generateStaticParams() {
  return (await latestPostIds()).map(id => ({ id }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const result = await loadPublicPost(id);
  if (result.kind !== 'ok') return { title: 'Post not found', robots: { index: false } };
  const post = result.data;
  const description = post.content.slice(0, 160).replace(/\s+/gu, ' ').trim();
  return {
    title: post.title,
    description,
    keywords: post.tags,
    alternates: { canonical: `/blog/${encodeURIComponent(post.postId)}` },
    authors: [{ name: post.author.name }],
    openGraph: { title: post.title, description, type: 'article', publishedTime: post.publishedAt, authors: [post.author.name], tags: post.tags },
  };
}

export default async function PostPage({ params }: Props) {
  const { id } = await params;
  const result = await loadPublicPost(id);
  if (result.kind === 'ok') return <PostArticle post={result.data} />;
  if (result.kind === 'error') return <LoadFailed message={result.message} retryHref={`/blog/${encodeURIComponent(id)}`} />;
  notFound();
}
