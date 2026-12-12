import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PostView } from '@/features/blog/post-view';
import type { PostDetail } from '@/features/blog/types';
import { PublicContentBoundary } from '@/features/public-content/boundary';
import { loadPublicSnapshot } from '@/features/public-content/server';

// Anonymous canonical route: ISR. Proxy checks a fresh public revision before serving this snapshot.
export const revalidate = 300;
export const dynamic = 'force-static';
export function generateStaticParams() { return []; }
type Props = { params: Promise<{ id: string; revision?: string }> };
async function read({ params }: Props) { const { id, revision } = await params; return loadPublicSnapshot<PostDetail>('post', id, revision); }
export async function generateMetadata(props: Props): Promise<Metadata> {
  const snapshot = await read(props);
  if (!snapshot) return { title: 'Post not found', robots: { index: false } };
  const post = snapshot.data;
  return { title: post.title, description: post.content.slice(0, 160).replace(/\s+/gu, ' ').trim(),
    alternates: { canonical: '/blog/' + post.postId },
    openGraph: { title: post.title, type: 'article', publishedTime: post.publishedAt, authors: [post.author.name] } };
}
export default async function PublicPostPage(props: Props) {
  const snapshot = await read(props);
  if (!snapshot || snapshot.data.status !== 'PUBLISHED' || snapshot.data.isHidden) notFound();
  return <PublicContentBoundary kind="post" id={snapshot.data.postId} revision={snapshot.revision}><PostView post={snapshot.data} /></PublicContentBoundary>;
}
