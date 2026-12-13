import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { FavoriteButton } from '@/features/favorites';
import { CloneButton } from '@/features/itineraries/clone-button';
import { ItineraryView } from '@/features/itineraries/itinerary-view';
import { loadCountryNames } from '@/features/itineraries/server';
import type { Itinerary } from '@/features/itineraries/types';
import { ReportAction } from '@/features/reports/report-action';
import { PublicContentBoundary } from '@/features/public-content/boundary';
import { loadPublicSnapshot } from '@/features/public-content/server';

// Public, cookie-free ISR. Signed-in viewers and later day pages keep the dynamic view via proxy.
export const revalidate = 300;
export const dynamic = 'force-static';
export function generateStaticParams() { return []; }
type Props = { params: Promise<{ id: string; revision?: string }> };
async function read({ params }: Props) { const { id, revision } = await params; return loadPublicSnapshot<Itinerary>('itinerary', id, revision); }
export async function generateMetadata(props: Props): Promise<Metadata> {
  const snapshot = await read(props);
  if (!snapshot) return { title: 'Itinerary not available', robots: { index: false } };
  const item = snapshot.data;
  return { title: item.title, description: item.dayCount + '-day public itinerary' + (item.cities.length ? ' through ' + item.cities.join(', ') : '') + '.',
    alternates: { canonical: '/explore/itineraries/' + item.itineraryId } };
}
export default async function PublicItineraryPage(props: Props) {
  const [snapshot, countryNames] = await Promise.all([read(props), loadCountryNames()]);
  if (!snapshot || snapshot.data.visibility !== 'PUBLIC' || snapshot.data.isHidden) notFound();
  const item = snapshot.data, here = '/explore/itineraries/' + item.itineraryId;
  return <PublicContentBoundary kind="itinerary" id={item.itineraryId} revision={snapshot.revision}><div className="stack">
    <Link href="/explore/itineraries" className="text-sm">All public itineraries</Link>
    <ItineraryView itinerary={item} countryNames={countryNames} isOwner={false} requestedDayPage={1}
      dayPageHref={page => page > 1 ? here + '?dayPage=' + page : here}
      actions={<><FavoriteButton target={{ type: 'itinerary', id: item.itineraryId }} name={item.title} /><CloneButton itineraryId={item.itineraryId} returnTo={here} /><ReportAction targetType="ITINERARY" targetId={item.itineraryId} /></>} />
  </div></PublicContentBoundary>;
}
