'use client';

import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import type { SeatSelectorProps } from '@/features/flight-bookings/seat-selection';

/**
 * FLT-28: presentation-only seat picker for ONE flight segment.
 * It never calls the API. The booking page loads the seat map and saves every flight together;
 * this component only shows seats and reports the new choices through onChange.
 * Seats in `value` count as selected even if the API also lists them as occupied (they are this booking's own).
 */
export function SeatSelector({ segment, passengers, value, onChange, onRetry, disabled = false, label }: SeatSelectorProps & { label?: string }) {
  const readOnly = disabled || !segment.modifiable;
  const [activeId, setActiveId] = useState(passengers[0]?.passengerId ?? '');
  const active = passengers.some(p => p.passengerId === activeId) ? activeId : (passengers[0]?.passengerId ?? '');

  const ownerBySeat = useMemo(() => {
    const map = new Map<number, string>();
    for (const choice of value) map.set(choice.seatNumber, choice.passengerId);
    return map;
  }, [value]);
  const occupied = useMemo(() => new Set(segment.occupiedSeatNumbers), [segment.occupiedSeatNumbers]);
  const nameOf = (id: string) => passengers.find(p => p.passengerId === id)?.name ?? 'another passenger';
  const seatOf = (id: string) => value.find(choice => choice.passengerId === id)?.seatNumber;
  const seats = useMemo(() => Array.from({ length: Math.max(0, segment.capacity) }, (_, i) => i + 1), [segment.capacity]);

  function pick(seat: number) {
    if (readOnly || !active) return;
    const owner = ownerBySeat.get(seat);
    if (owner === active) return onChange(value.filter(choice => choice.passengerId !== active)); // tap again to clear
    if (owner || occupied.has(seat)) return;
    const next = [...value.filter(choice => choice.passengerId !== active), { passengerId: active, seatNumber: seat }];
    onChange(next);
    // Move to the next passenger who still has no seat.
    const waiting = passengers.find(p => p.passengerId !== active && !next.some(choice => choice.passengerId === p.passengerId));
    if (waiting) setActiveId(waiting.passengerId);
  }

  if (passengers.length === 0) {
    return <p className="m-0 text-sm text-muted">There are no passengers who need a seat on this flight. Infants travel on an adult's lap.</p>;
  }

  return (
    <section aria-label={label ? `Seat selection, ${label}` : 'Seat selection'} className="grid gap-4 rounded-card border border-border bg-card p-4">
      {/* Only when the flight itself is locked; a temporary disabled state (saving) must not flash this message. */}
      {!segment.modifiable && <p role="status" className="m-0 text-sm text-muted">Seats can no longer be changed for this flight. Your current seats are shown.</p>}
      <div role="group" aria-label="Choose a seat for" className="flex flex-wrap gap-2">
        {passengers.map(p => {
          const seat = seatOf(p.passengerId);
          const on = p.passengerId === active;
          return (
            <button key={p.passengerId} type="button" aria-pressed={on} disabled={readOnly}
              onClick={() => setActiveId(p.passengerId)}
              className={`min-h-11 rounded-control border px-3 py-2 text-left text-sm disabled:cursor-not-allowed ${on ? 'border-primary bg-primary/10 font-semibold text-ink' : 'border-border bg-card text-body'}`}>
              {p.name}
              <span className="block text-xs text-muted">{seat ? `Seat ${seat}` : 'No seat chosen'}</span>
            </button>
          );
        })}
      </div>

      <ul aria-label="Legend" className="m-0 flex list-none flex-wrap gap-4 p-0 text-xs text-muted">
        <li className="flex items-center gap-1"><span aria-hidden="true" className="inline-block h-4 w-4 rounded-control border border-border bg-card" />Available</li>
        <li className="flex items-center gap-1"><span aria-hidden="true" className="inline-block h-4 w-4 rounded-control border border-primary bg-primary" />Selected by the passenger above</li>
        <li className="flex items-center gap-1"><span aria-hidden="true" className="inline-block h-4 w-4 rounded-control border border-primary/40 bg-primary/10" />Chosen by another passenger</li>
        <li className="flex items-center gap-1"><span aria-hidden="true" className="inline-block h-4 w-4 rounded-control border border-border bg-canvas opacity-60" />Taken</li>
      </ul>

      <div className="grid grid-cols-[repeat(auto-fill,minmax(2.75rem,1fr))] gap-2" role="group" aria-label="Seats">
        {seats.map(seat => {
          const owner = ownerBySeat.get(seat);
          const mine = owner === active;
          const other = Boolean(owner) && !mine;
          const taken = !owner && occupied.has(seat);
          const state = mine ? `selected for ${nameOf(owner!)}` : other ? `chosen for ${nameOf(owner!)}` : taken ? 'taken' : 'available';
          const style = mine ? 'border-primary bg-primary text-white font-bold'
            : other ? 'border-primary/40 bg-primary/10 text-ink opacity-70'
            : taken ? 'border-border bg-canvas text-muted line-through opacity-60'
            : 'border-border bg-card text-ink hover:bg-canvas';
          return (
            <button key={seat} type="button" aria-label={`Seat ${seat}, ${state}`} aria-pressed={mine}
              disabled={readOnly || taken || other} onClick={() => pick(seat)}
              className={`min-h-11 rounded-control border text-sm disabled:cursor-not-allowed ${style}`}>
              {seat}
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" onClick={onRetry}>Refresh seats</Button>
        {!readOnly && <Button variant="secondary" disabled={value.length === 0} onClick={() => onChange([])}>Clear all seats</Button>}
        <span role="status" className="text-sm text-muted">{value.length} of {passengers.length} passengers have a seat</span>
      </div>
    </section>
  );
}
