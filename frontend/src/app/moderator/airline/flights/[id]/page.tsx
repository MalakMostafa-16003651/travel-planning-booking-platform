import type { Metadata } from 'next';
import { AirlineGate } from '@/features/airline-moderator/airline-gate';
import { FlightManager } from '@/features/airline-moderator/flight-manager';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Manage flight' };

export default async function ManageFlightPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const query = await searchParams;
  return <AirlineGate><FlightManager key={id} flightId={id} cabinsFailed={query.cabinsFailed === '1'} /></AirlineGate>;
}
