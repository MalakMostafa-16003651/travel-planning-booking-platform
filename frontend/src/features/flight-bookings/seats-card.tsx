'use client';

import { useMemo, type ComponentType } from 'react';
import { Card } from '@/components/ui/card';
import { SeatSelector } from '@/features/flights/seat-selector';
import { SeatSelection, type SeatSelectorProps } from './seat-selection';
import type { BookingSegment, FlightBooking } from './types';

const legLabels = ['Outbound', 'Return'];
type Leg = Pick<BookingSegment, 'flightId' | 'flightNumber' | 'departureAirportCode' | 'arrivalAirportCode'>;

/** Gamila's selector inside a labelled section per flight, so two flights are told apart (also by screen readers). */
function labelledSelector(legs: Leg[]): ComponentType<SeatSelectorProps> {
  return function LabelledSeatSelector(props: SeatSelectorProps) {
    const index = legs.findIndex(leg => leg.flightId === props.segment.flightId);
    const leg = legs[index];
    const title = legs.length > 1 ? `${legLabels[index] ?? 'Flight'} seats` : 'Your seats';
    return (
      <section aria-label={leg ? `${title}, ${leg.flightNumber}` : title} className="grid gap-2">
        <h3 className="m-0 text-base">
          {title}
          {leg && <span className="font-normal text-muted"> · {leg.flightNumber}, {leg.departureAirportCode} to {leg.arrivalAirportCode}</span>}
        </h3>
        <SeatSelector {...props} />
      </section>
    );
  };
}

/**
 * FLT-28 (bonus). Gamila's SeatSelector shows one flight; SeatSelection loads the seat map and saves every
 * flight of the booking in one PUT, so choosing seats on one flight never clears the other.
 */
export function SeatsCard({ booking }: { booking: FlightBooking }) {
  const legKey = booking.segments.map(segment => `${segment.flightId}:${segment.flightNumber}`).join('|');
  // Stable per trip, so the selector keeps the traveler it is choosing for while the draft changes.
  const Selector = useMemo(() => labelledSelector(booking.segments), [legKey]);

  return (
    <Card className="grid gap-4">
      <div>
        <h2 className="m-0">Seats</h2>
        <p className="m-0 mt-2 text-sm text-muted">Choose a seat for each traveler. Infants sit on an adult’s lap. Seats can be changed until departure.</p>
      </div>
      <SeatSelection booking={booking} Selector={Selector} />
    </Card>
  );
}
