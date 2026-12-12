import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ErrorAlert } from '@/components/ui/error-alert';
import { ItineraryView } from '@/features/itineraries/itinerary-view';
import { PublicItineraryActions } from '@/features/itineraries/public-itinerary-actions';
import { loadCountryNames, loadPublicItinerary } from '@/features/itineraries/server';

// Rendering: ISR (Incremental Static Regeneration). A public itinerary is the same for every visitor, so it is
// rendered once from the anonymous public endpoint and served from the cache; it never contains owner-only data.
// Day pages live in the path (/explore/itineraries/{id}/days/2), because reading searchParams would make the
// route dynamic. Freshness: the /api proxy expires the cache on every content write, including an admin hide
// (GEN-10), the owner making it private, and the owner's deactivation, so it is gone on the next request; it
// also regenerates at most every 5 minutes. Owner/guest actions are a Client Component. See docs/m2/RENDERING.md.
export const revalidate = 300; // = PUBLIC_REVALIDATE_SECONDS (route segment config must be a literal)
export const dynamicParams = true;

type Props = { params: Promise<{ id: string; days?: string[] }> };

export function generateStaticParams() {
  return [];
}

function readDayPage(segments: string[] = []): number | null {
  if (segments.length === 0) return 1;
  if (segments.length === 2 && segments[0] === 'days' && /^[1-9]\d{0,3}$/u.test(segments[1])) return Number(segments[1]);
  return null;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id, days } = await params;
  const dayPage = readDayPage(days);
  const result = dayPage ? await loadPublicItinerary(id) : null;
  if (!result || result.kind !== 'ok') return { title: 'Itinerary not available', robots: { index: false } };
  const { title, dayCount, cities, author } = result.data;
  const description = `${dayCount}-day public itinerary${cities.length ? ` through ${cities.join(', ')}` : ''}${author ? ` by ${author.name}` : ''}.`;
  return {
    title,
    description,
    alternates: { canonical: `/explore/itineraries/${encodeURIComponent(id)}` },
    openGraph: { title, description, type: 'article' },
    robots: dayPage && dayPage > 1 ? { index: false, follow: true } : undefined,
  };
}

export default async function PublicItineraryPage({ params }: Props) {
  const { id, days } = await params;
  const dayPage = readDayPage(days);
  if (!dayPage) notFound();
  const pathname = `/explore/itineraries/${encodeURIComponent(id)}`;
  const dayPageHref = (page: number) => (page > 1 ? `${pathname}/days/${page}` : pathname);
  const here = dayPageHref(dayPage);
  const [result, countryNames] = await Promise.all([loadPublicItinerary(id), loadCountryNames()]);
  if (result.kind === 'not-found') notFound();
  if (result.kind !== 'ok') {
    return <div className="stack"><ErrorAlert title="This itinerary could not be loaded" message={result.kind === 'error' ? result.message : 'Please try again.'} /><a href={here}>Try again</a></div>;
  }
  const itinerary = result.data;
  return (
    <div className="stack">
      <Link href="/explore/itineraries" className="text-sm">All public itineraries</Link>
      <ItineraryView
        itinerary={itinerary}
        countryNames={countryNames}
        isOwner={false}
        requestedDayPage={dayPage}
        dayPageHref={dayPageHref}
        actions={<PublicItineraryActions itineraryId={itinerary.itineraryId} ownerId={itinerary.userId} title={itinerary.title} returnTo={here} />}
      />
    </div>
  );
}
