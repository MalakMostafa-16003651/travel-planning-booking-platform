import type { Metadata } from 'next';
import { readPage } from '@/components/data-table';
import { AirlineGate } from '@/features/airline-moderator/airline-gate';
import { FlightsList } from '@/features/airline-moderator/flights-list';
import type { FlightStatus } from '@/lib/flights/types';

// Rendering: dynamic. The list depends on ?status= and ?page= and on the signed-in moderator's airline.
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Your flights' };

const STATUSES: FlightStatus[] = ['SCHEDULED', 'CANCELLED', 'DEPARTED'];
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function AirlineFlightsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const raw = await searchParams;
  const status = one(raw.status);
  const page = readPage(raw);
  return (
    <AirlineGate>
      <FlightsList page={page} status={STATUSES.includes(status as FlightStatus) ? (status as FlightStatus) : ''} />
    </AirlineGate>
  );
}
