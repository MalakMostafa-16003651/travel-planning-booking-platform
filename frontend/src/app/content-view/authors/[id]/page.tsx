import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { authorHref, pageParam } from '@/features/blog/format';
import { LoadFailed } from '@/features/blog/page-states';
import { loadAuthor } from '@/features/blog/server';

// Rendering: dynamic, server-rendered per request from a public, cookie-free API read that is never cached:
// the backend answers 404 for a deactivated author (ACC-12) and that must apply at once. See docs/m2/BLOG.md.
export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

async function read({ params, searchParams }: Props) {
  const { id } = await params;
  const query = await searchParams;
  const page = pageParam(query.page);
  const itinerariesPage = pageParam(query.itinerariesPage);
  return { id, page, itinerariesPage, result: await loadAuthor(id, page, itinerariesPage) };
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { result, page, itinerariesPage } = await read(props);
  if (result.kind !== 'ok') return { title: 'Author not found', robots: { index: false } };
  return {
    title: `${result.data.name}, travel stories`,
    description: `Travel stories and public itineraries by ${result.data.name}.`,
    robots: page > 1 || itinerariesPage > 1 ? { index: false, follow: true } : undefined,
  };
}

export default async function AuthorPage(props: Props) {
  const { id, page, itinerariesPage, result } = await read(props);
  if (result.kind === 'not-found') notFound();
  const here = (posts: number, trips: number) => {
    const query = new URLSearchParams();
    if (posts > 1) query.set('page', String(posts));
    if (trips > 1) query.set('itinerariesPage', String(trips));
    return query.size ? `${authorHref(id)}?${query}` : authorHref(id);
  };
  if (result.kind !== 'ok') return <LoadFailed message={result.kind === 'error' ? result.message : 'This author could not be loaded.'} retryHref={here(page, itinerariesPage)} />;
  const author = result.data;

  return <AuthorView author={author} page={page} itinerariesPage={itinerariesPage} />;
}

import { AuthorView } from '@/features/blog/author-view';
