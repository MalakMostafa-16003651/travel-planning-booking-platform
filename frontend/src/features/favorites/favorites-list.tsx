import Link from 'next/link';
import { Building2, Map } from 'lucide-react';
import { Pagination } from '@/components/data-table';
import { buttonClassName } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { RemoveFavorite } from './remove-favorite';
import { targetOf, type Favorite, type FavoriteTargetType } from './types';

export const FAVORITES_PATH = '/favorites';
export const FAVORITES_PAGE_SIZE = 10;

export const favoriteTabs: { type: FavoriteTargetType; param: string; label: string }[] = [
  { type: 'hotel', param: 'hotels', label: 'Hotels' },
  { type: 'itinerary', param: 'itineraries', label: 'Public itineraries' },
];

export function parseTab(value: string | undefined): FavoriteTargetType {
  return value === 'itineraries' ? 'itinerary' : 'hotel';
}

/** Tab and page live in the URL; Hotels and page 1 are left out so each list has one address. */
export function favoritesHref(type: FavoriteTargetType, page = 1): string {
  const query = new URLSearchParams();
  if (type === 'itinerary') query.set('tab', 'itineraries');
  if (page > 1) query.set('page', String(page));
  return query.size ? `${FAVORITES_PATH}?${query}` : FAVORITES_PATH;
}

export function FavoriteTabs({ current }: { current: FavoriteTargetType }) {
  return (
    <nav aria-label="Favourite types" className="flex gap-2 overflow-x-auto border-b border-border">
      {favoriteTabs.map(({ type, label }) => (
        <Link
          key={type}
          href={favoritesHref(type)}
          aria-current={type === current ? 'page' : undefined}
          className={`-mb-px inline-flex min-h-11 items-center border-b-2 px-4 text-sm no-underline ${type === current ? 'border-primary font-semibold text-ink' : 'border-transparent text-muted hover:text-ink'}`}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}

const empty: Record<FavoriteTargetType, { title: string; description: string; href: string; action: string }> = {
  hotel: { title: 'No saved hotels', description: 'Save a hotel from its page and it will appear here.', href: '/hotels', action: 'Search hotels' },
  itinerary: { title: 'No saved itineraries', description: 'Save a public itinerary and it will appear here.', href: '/explore/itineraries', action: 'Explore itineraries' },
};

/** `ownerId` is the traveler the items were read for (see ViewerBound). */
export function FavoritesList({ type, items, page, ownerId }: { type: FavoriteTargetType; items: Favorite[]; page: number; ownerId: string }) {
  const totalPages = Math.max(1, Math.ceil(items.length / FAVORITES_PAGE_SIZE));
  const shown = items.slice((page - 1) * FAVORITES_PAGE_SIZE, page * FAVORITES_PAGE_SIZE);
  if (items.length === 0) {
    const { title, description, href, action } = empty[type];
    return <EmptyState title={title} description={description} action={<Link href={href} className={buttonClassName('primary')}>{action}</Link>} />;
  }
  if (shown.length === 0) {
    return <EmptyState title="This page is empty" description={`There ${totalPages === 1 ? 'is only 1 page' : `are only ${totalPages} pages`}.`} action={<Link href={favoritesHref(type)} className={buttonClassName('primary')}>Go to the first page</Link>} />;
  }
  return (
    <div className="grid gap-4">
      <ul className="m-0 grid list-none gap-3 p-0">
        {shown.map(favorite => <li key={favorite.favoriteId}><FavoriteRow favorite={favorite} ownerId={ownerId} /></li>)}
      </ul>
      <Pagination page={page} totalPages={totalPages} total={items.length} pageSize={FAVORITES_PAGE_SIZE} label="Favourite pages" hrefForPage={next => favoritesHref(type, next)} />
    </div>
  );
}

const dateFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** One saved item. An unavailable target shows no name or content at all: only that it is gone (no leak). */
function FavoriteRow({ favorite, ownerId }: { favorite: Favorite; ownerId: string }) {
  const target = targetOf(favorite);
  const isHotel = target?.type === 'hotel';
  const Icon = isHotel ? Building2 : Map;
  const saved = `Saved ${dateFormat.format(new Date(favorite.createdAt))}`;

  if (!favorite.available || (isHotel ? !favorite.hotel : !favorite.itinerary)) {
    const noun = isHotel ? 'hotel' : 'itinerary';
    return (
      <article className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-dashed border-border bg-canvas p-4">
        <div className="flex min-w-0 items-start gap-3">
          <Icon size={20} aria-hidden="true" className="mt-0.5 shrink-0 text-muted" />
          <div className="grid gap-1">
            <p className="m-0 font-semibold text-ink">This {noun} is no longer available</p>
            <p className="m-0 text-sm text-muted">It was removed, hidden or made private. {saved}.</p>
          </div>
        </div>
        <RemoveFavorite favoriteId={favorite.favoriteId} target={target} name={`This unavailable ${noun}`} ownerId={ownerId} />
      </article>
    );
  }

  const title = isHotel ? favorite.hotel!.name : favorite.itinerary!.title;
  const href = isHotel ? `/hotels/${encodeURIComponent(favorite.hotel!.hotelId)}` : `/explore/itineraries/${encodeURIComponent(favorite.itinerary!.itineraryId)}`;
  const detail = isHotel
    ? `${favorite.hotel!.city}, ${favorite.hotel!.countryCode}`
    : [favorite.itinerary!.cities.join(', ') || favorite.itinerary!.countries.join(', '), `${favorite.itinerary!.dayCount} ${favorite.itinerary!.dayCount === 1 ? 'day' : 'days'}`].filter(Boolean).join(' · ');

  return (
    <article className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-border bg-card p-4">
      <div className="flex min-w-0 items-start gap-3">
        <Icon size={20} aria-hidden="true" className="mt-0.5 shrink-0 text-primary" />
        <div className="grid min-w-0 gap-1">
          <h2 className="m-0 text-base"><Link href={href} className="break-words text-ink">{title}</Link></h2>
          <p className="m-0 text-sm text-muted">{detail} · {saved}</p>
        </div>
      </div>
      <RemoveFavorite favoriteId={favorite.favoriteId} target={target} name={title} ownerId={ownerId} />
    </article>
  );
}
