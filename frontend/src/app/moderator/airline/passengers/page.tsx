import type { Metadata } from 'next';
import { AirlineGate } from '@/features/airline-moderator/airline-gate';
import { PassengerList } from '@/features/airline-moderator/passenger-list';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Passengers' };

export default async function PassengersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const raw = (await searchParams).flightId;
  const flightId = typeof raw === 'string' && /^[a-f\d]{24}$/i.test(raw) ? raw : undefined;
  return <AirlineGate><PassengerList initialFlightId={flightId} /></AirlineGate>;
}
