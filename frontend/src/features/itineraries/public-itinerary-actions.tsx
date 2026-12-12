'use client';

import Link from 'next/link';
import { buttonClassName } from '@/components/ui/button';
import { useSession } from '@/features/auth/session-provider';
import { FavoriteButton } from '@/features/favorites';
import { ReportAction } from '@/features/reports/report-action';
import { CloneButton } from './clone-button';

/**
 * The viewer-specific part of the ISR public itinerary page. The page itself is cached and the same for everyone,
 * so who is looking (the owner, another traveler or a guest) is decided here, in the browser.
 */
export function PublicItineraryActions({ itineraryId, ownerId, title, returnTo }: { itineraryId: string; ownerId: string; title: string; returnTo: string }) {
  const { user } = useSession();
  if (user && user.userId === ownerId) {
    return <Link href={`/itineraries/${encodeURIComponent(itineraryId)}/edit`} className={buttonClassName('primary')}>Edit your itinerary</Link>;
  }
  return (
    <>
      <FavoriteButton target={{ type: 'itinerary', id: itineraryId }} name={title} />
      <CloneButton itineraryId={itineraryId} returnTo={returnTo} />
      <ReportAction targetType="ITINERARY" targetId={itineraryId} />
    </>
  );
}
