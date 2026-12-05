import type { Metadata } from 'next';
import { AirlineGate } from '@/features/airline-moderator/airline-gate';
import { FlightCreateForm } from '@/features/airline-moderator/flight-form';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Create flight' };

export default function NewFlightPage() {
  return <AirlineGate><FlightCreateForm /></AirlineGate>;
}
