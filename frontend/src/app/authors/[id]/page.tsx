import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AuthorView } from '@/features/blog/author-view';
import type { AuthorProfile } from '@/features/blog/types';
import { PublicContentBoundary } from '@/features/public-content/boundary';
import { loadPublicSnapshot } from '@/features/public-content/server';

// The first public page is ISR; proxy sends explicit page queries to the uncached dynamic view.
export const revalidate = 300;
export const dynamic = 'force-static';
export function generateStaticParams() { return []; }
type Props = { params: Promise<{ id: string; revision?: string }> };
async function read({ params }: Props) { const { id, revision } = await params; return loadPublicSnapshot<AuthorProfile>('author', id, revision); }
export async function generateMetadata(props: Props): Promise<Metadata> {
  const snapshot = await read(props);
  return snapshot ? { title: snapshot.data.name + ', travel stories', description: 'Travel stories and public itineraries by ' + snapshot.data.name + '.',
    alternates: { canonical: '/authors/' + snapshot.data.userId } } : { title: 'Author not found', robots: { index: false } };
}
export default async function PublicAuthorPage(props: Props) {
  const snapshot = await read(props); if (!snapshot) notFound();
  return <PublicContentBoundary kind="author" id={snapshot.data.userId} revision={snapshot.revision}><AuthorView author={snapshot.data} /></PublicContentBoundary>;
}
