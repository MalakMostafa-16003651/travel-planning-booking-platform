import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { pageHref, readPage, type SearchParams } from '@/components/data-table';
import { buttonClassName } from '@/components/ui/button';
import { ErrorAlert } from '@/components/ui/error-alert';
import { loginHref } from '@/config/routes';
import { getServerSession } from '@/lib/api/server-session';
import { CloneButton } from '@/features/itineraries/clone-button';
import { FavoriteButton } from '@/features/favorites';
import { ReportAction } from '@/features/reports/report-action';
import { ItineraryView } from '@/features/itineraries/itinerary-view';
import { loadCountryNames, loadItinerary } from '@/features/itineraries/server';

// Rendering: dynamic SSR, no caching. The same URL serves the owner's private trip and a
// public trip to anyone, so the response depends on the viewer's cookies and must never be
// shared. Private trips of other users are a 404 from the backend (ACC-11).
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Itinerary', robots: { index: false } };

export default async function ItineraryPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const pathname = `/itineraries/${encodeURIComponent(id)}`;
  const dayPage = readPage(query, 'dayPage');
  const dayPageHref = (page: number) => pageHref(pathname, query, page, 'dayPage');
  const here = dayPageHref(dayPage);
  const [result, countryNames, viewer] = await Promise.all([loadItinerary(id), loadCountryNames(), getServerSession().catch(() => null)]);
  if (result.kind === 'not-found' || result.kind === 'forbidden') notFound();
  if (result.kind === 'unauthenticated') redirect(loginHref(here));
  if (result.kind === 'error') {
    return <div className="stack"><ErrorAlert title="This itinerary could not be loaded" message={result.message} /><a href={here}>Try again</a></div>;
  }
  const itinerary = result.data;
  const isOwner = viewer?.userId === itinerary.userId;
  return (
    <div className="stack">
      <Link href={isOwner ? '/itineraries' : '/'} className="text-sm">{isOwner ? 'Your itineraries' : 'Home'}</Link>
      <ItineraryView
        itinerary={itinerary}
        countryNames={countryNames}
        isOwner={isOwner}
        requestedDayPage={dayPage}
        dayPageHref={dayPageHref}
        actions={isOwner
          ? <Link href={`${pathname}/edit`} className={buttonClassName('primary')}>Edit itinerary</Link>
          : itinerary.visibility === 'PUBLIC' && !itinerary.isHidden
            ? <><FavoriteButton target={{ type: 'itinerary', id: itinerary.itineraryId }} name={itinerary.title} /><CloneButton itineraryId={itinerary.itineraryId} returnTo={here} /><ReportAction targetType="ITINERARY" targetId={itinerary.itineraryId} /></>
            : undefined}
      />
    </div>
  );
}
