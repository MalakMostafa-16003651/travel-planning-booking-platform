import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import PostPage, { generateMetadata as postMetadata } from '@/app/blog/[id]/page';
import AuthorPage, { generateMetadata as authorMetadata } from '@/app/authors/[id]/page';
import ItineraryPage, { generateMetadata as itineraryMetadata } from '@/app/explore/itineraries/[id]/page';
import { CONTENT_ID, CONTENT_REVISION } from '@/features/public-content/revision';

// Revision-keyed ISR; proxy also validates direct HTML, RSC and prefetch access to this route.
export const revalidate = 300;
export const dynamic = 'force-static';
export function generateStaticParams() { return []; }
type Props = { params: Promise<{ kind: string; id: string; revision: string }> };
async function choose(props: Props) {
  const value = await props.params;
  if (!CONTENT_ID.test(value.id) || !CONTENT_REVISION.test(value.revision)) notFound();
  if (value.kind === 'post') return { page: PostPage, metadata: postMetadata };
  if (value.kind === 'author') return { page: AuthorPage, metadata: authorMetadata };
  if (value.kind === 'itinerary') return { page: ItineraryPage, metadata: itineraryMetadata };
  notFound();
}
export async function generateMetadata(props: Props): Promise<Metadata> { return (await choose(props)).metadata(props); }
export default async function RevisionPage(props: Props) { return (await choose(props)).page(props); }
