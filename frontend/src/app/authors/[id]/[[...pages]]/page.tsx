import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Pagination } from '@/components/data-table';
import { EmptyState } from '@/components/ui/empty-state';
import { authorHref, formatDateOnly, formatMonth, plural } from '@/features/blog/format';
import { LoadFailed } from '@/features/blog/page-states';
import { PostCardList } from '@/features/blog/post-card';
import { loadAuthor } from '@/features/blog/server';

// Rendering: ISR (Incremental Static Regeneration). A public author page is the same for every visitor and
// changes rarely, so it is rendered once and served from the cache. Pagination lives in the path, not the query
// string (/authors/{id}/posts/2/itineraries/3), because reading searchParams would make the route dynamic.
// Freshness: the /api proxy expires the cache on every content write, including the author's deactivation
// (ACC-12) and an admin suspension, so the page answers 404 on the next request; it also regenerates at most
// every 5 minutes. Only anonymous data is read. See docs/m2/RENDERING.md.
export const revalidate = 300; // = PUBLIC_REVALIDATE_SECONDS (route segment config must be a literal)
export const dynamicParams = true;

type Props = { params: Promise<{ id: string; pages?: string[] }> };

export function generateStaticParams() {
  return [];
}

/** /posts/{n} and /itineraries/{n} in any order; anything else is not a page of this author. */
function readPages(segments: string[] = []): { page: number; itinerariesPage: number } | null {
  if (segments.length % 2 !== 0 || segments.length > 4) return null;
  const pages = { page: 1, itinerariesPage: 1 };
  const seen = new Set<string>();
  for (let index = 0; index < segments.length; index += 2) {
    const [name, value] = [segments[index], segments[index + 1]];
    if (seen.has(name) || !/^[1-9]\d{0,5}$/u.test(value)) return null;
    seen.add(name);
    if (name === 'posts') pages.page = Number(value);
    else if (name === 'itineraries') pages.itinerariesPage = Number(value);
    else return null;
  }
  return pages;
}

function authorPageHref(id: string, posts: number, trips: number): string {
  return `${authorHref(id)}${posts > 1 ? `/posts/${posts}` : ''}${trips > 1 ? `/itineraries/${trips}` : ''}`;
}

async function read({ params }: Props) {
  const { id, pages } = await params;
  const parsed = readPages(pages);
  if (!parsed) return { id, page: 1, itinerariesPage: 1, result: { kind: 'not-found' } as const };
  return { id, ...parsed, result: await loadAuthor(id, parsed.page, parsed.itinerariesPage) };
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { id, result, page, itinerariesPage } = await read(props);
  if (result.kind !== 'ok') return { title: 'Author not found', robots: { index: false } };
  const description = `Travel stories and public itineraries by ${result.data.name}.`;
  return {
    title: `${result.data.name}, travel stories`,
    description,
    alternates: { canonical: authorHref(id) },
    openGraph: { title: `${result.data.name}, travel stories`, description, type: 'profile' },
    robots: page > 1 || itinerariesPage > 1 ? { index: false, follow: true } : undefined,
  };
}

export default async function AuthorPage(props: Props) {
  const { id, page, itinerariesPage, result } = await read(props);
  if (result.kind === 'not-found') notFound();
  const here = (posts: number, trips: number) => authorPageHref(id, posts, trips);
  if (result.kind !== 'ok') return <LoadFailed message={result.kind === 'error' ? result.message : 'This author could not be loaded.'} retryHref={here(page, itinerariesPage)} />;
  const author = result.data;

  return (
    <div className="stack">
      <header>
        <Link href="/blog" className="text-sm">All stories</Link>
        <h1 className="m-0 mt-3 wrap-anywhere">{author.name}</h1>
        <p className="m-0 mt-2 text-muted">Joined <time dateTime={author.joinedAt}>{formatMonth(author.joinedAt)}</time></p>
      </header>

      <section aria-labelledby="author-posts" className="grid min-w-0 gap-4">
        <h2 id="author-posts" className="m-0">Published posts <span className="text-base font-normal text-muted">({author.posts.total})</span></h2>
        {author.posts.items.length === 0
          ? <EmptyState title={author.posts.total === 0 ? 'No published posts yet' : 'This page is empty'} />
          : <PostCardList posts={author.posts.items} headingLevel="h3" />}
        <Pagination page={author.posts.page} totalPages={author.posts.totalPages} label="Post pages" hrefForPage={target => here(target, itinerariesPage)} />
      </section>

      <section aria-labelledby="author-itineraries" className="grid min-w-0 gap-4">
        <h2 id="author-itineraries" className="m-0">Public itineraries <span className="text-base font-normal text-muted">({author.itineraries.total})</span></h2>
        {author.itineraries.items.length === 0 ? (
          <EmptyState title={author.itineraries.total === 0 ? 'No public itineraries yet' : 'This page is empty'} />
        ) : (
          <ul className="m-0 grid list-none gap-3 p-0 md:grid-cols-2">
            {author.itineraries.items.map(itinerary => (
              <li key={itinerary.itineraryId} className="grid min-w-0 gap-1 rounded-card border border-border bg-card p-5">
                <h3 className="m-0 text-lg wrap-anywhere">
                  {/* Kiki's public itinerary page (ITN-21). */}
                  <Link href={`/explore/itineraries/${encodeURIComponent(itinerary.itineraryId)}`}>{itinerary.title}</Link>
                </h3>
                <p className="m-0 text-sm text-muted">
                  {plural(itinerary.dayCount, 'day')}
                  {itinerary.cities.length > 0 && ` · ${itinerary.cities.join(', ')}`}
                  {' · '}{formatDateOnly(itinerary.startDate)}{itinerary.endDate && ` to ${formatDateOnly(itinerary.endDate)}`}
                </p>
              </li>
            ))}
          </ul>
        )}
        <Pagination page={author.itineraries.page} totalPages={author.itineraries.totalPages} label="Itinerary pages" hrefForPage={target => here(page, target)} />
      </section>
    </div>
  );
}
