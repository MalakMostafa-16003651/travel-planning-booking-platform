import type { Metadata } from 'next';
import { AirlineGate } from '@/features/airline-moderator/airline-gate';
import { PoliciesForm } from '@/features/airline-moderator/policies-form';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Airline policies' };

export default function PoliciesPage() {
  return <AirlineGate><PoliciesForm /></AirlineGate>;
}
