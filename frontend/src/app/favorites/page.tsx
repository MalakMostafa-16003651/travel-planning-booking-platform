import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { readPage } from '@/components/data-table';
import { ErrorAlert } from '@/components/ui/error-alert';
import { loginHref } from '@/config/routes';
import { FavoriteTabs, FavoritesList, favoritesHref, parseTab } from '@/features/favorites/favorites-list';
import { loadFavoritesOfType } from '@/features/favorites/server';
import { ViewerBound } from '@/features/favorites/viewer-bound';
import { getServerSession } from '@/lib/api/server-session';

// Rendering: dynamic SSR. Favourites are private to the traveler and their availability can change at any time,
// so every read is fresh (no-store) and nothing is cached. The tab and page live in the URL.
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Favourites', robots: { index: false } };

type Query = Record<string, string | string[] | undefined>;

export default async function FavoritesPage({ searchParams }: { searchParams: Promise<Query> }) {
  const query = await searchParams;
  const type = parseTab(Array.isArray(query.tab) ? query.tab[0] : query.tab);
  const page = readPage(query);
  const here = favoritesHref(type, page);

  const user = await getServerSession();
  if (!user) redirect(loginHref(here));
  if (user.role !== 'USER') {
    return (
      <section className="stack" aria-labelledby="favorites-denied">
        <h1 id="favorites-denied" className="m-0">Access denied</h1>
        <p className="m-0">Only traveler accounts have favourites.</p>
        <div><Link href="/">Back to home</Link></div>
      </section>
    );
  }

  const result = await loadFavoritesOfType(type);
  if (result.kind === 'unauthenticated') redirect(loginHref(here));

  return (
    <div className="stack">
      <header>
        <h1 className="m-0">Favourites</h1>
        <p className="m-0 mt-2 text-muted">Hotels and public itineraries you saved.</p>
      </header>
      <FavoriteTabs current={type} />
      <ViewerBound ownerId={user.userId}>
      {result.kind === 'ok' ? (
        <>
          {result.data.truncated && <p role="status" className="m-0 text-sm text-muted">Showing your 200 most recent favourites.</p>}
          <FavoritesList type={type} items={result.data.items} page={page} ownerId={user.userId} />
        </>
      ) : result.kind === 'forbidden' ? (
        <ErrorAlert title="Favourites are not available" message="Only traveler accounts have favourites." />
      ) : (
        <div className="grid gap-3">
          <ErrorAlert title="Your favourites could not be loaded" message={result.message} />
          <div><a href={here}>Try again</a></div>
        </div>
      )}
      </ViewerBound>
    </div>
  );
}
