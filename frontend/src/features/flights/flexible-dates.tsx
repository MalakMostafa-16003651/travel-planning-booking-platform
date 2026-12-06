'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { apiClient } from '@/lib/api/client';
import { criteriaToParams, formatPrice } from '@/lib/flights/format';
import type { FlightSort, SearchCriteria } from '@/lib/flights/types';

interface Fare { date: string; lowestFare: number }
/** The fares on screen, with the route and range they were loaded for. */
interface Loaded { key: string; fares: Map<string, number> }

const DAY_MS = 86_400_000;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Build a date-only window without timezone drift or invalid calendar dates. */
function dateWindow(date: string): string[] {
  const middle = Date.parse(`${date}T00:00:00Z`);
  if (!ISO_DAY.test(date) || !Number.isFinite(middle) || new Date(middle).toISOString().slice(0, 10) !== date) return [];
  const days = [-3, -2, -1, 0, 1, 2, 3].map(offset => new Date(middle + offset * DAY_MS).toISOString().split('T')[0]);
  return days.every(day => ISO_DAY.test(day)) ? days : [];
}

function dayLabel(date: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: '2-digit', month: 'short' }).format(new Date(`${date}T00:00:00Z`));
}

/**
 * Flexible dates: the chosen departure date and the 3 days either side, each with the lowest Economy fare.
 * Clicking a date opens the same search for that date. The strip is an extra: if its fares cannot be
 * loaded, the results below are unaffected and the dates simply show no fare.
 */
export function FlexibleDates({ criteria, sortBy, minPrice, maxPrice }: {
  criteria: SearchCriteria;
  sortBy?: FlightSort;
  minPrice: string;
  maxPrice: string;
}) {
  const { departureAirportCode, arrivalAirportCode, departureDate, roundTrip, returnDate } = criteria;
  const days = useMemo(() => dateWindow(departureDate), [departureDate]);
  const valid = days.length > 0;
  const key = `${departureAirportCode}:${arrivalAirportCode}:${days[0]}:${days[6]}`;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!valid) return;
    const controller = new AbortController();
    setFailed(false);
    const params = new URLSearchParams({ departureAirportCode, arrivalAirportCode, from: days[0], to: days[6] });
    apiClient<Fare[]>(`/flights/search/fares?${params}`, { signal: controller.signal })
      .then(fares => { if (!controller.signal.aborted) setLoaded({ key, fares: new Map(fares.map(f => [f.date, f.lowestFare])) }); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [valid, key, departureAirportCode, arrivalAirportCode, days]);

  if (!valid) return null;
  // Only fares that belong to the dates on screen are shown.
  const fares = loaded?.key === key ? loaded.fares : null;

  function href(date: string): string {
    // A round trip cannot return before it leaves: move the return date with the departure if needed.
    const nextReturn = roundTrip && returnDate && returnDate < date ? date : returnDate;
    const params = criteriaToParams({ ...criteria, departureDate: date, returnDate: nextReturn });
    if (sortBy) params.set('sortBy', sortBy);
    if (minPrice) params.set('minPrice', minPrice);
    if (maxPrice) params.set('maxPrice', maxPrice);
    return `/flights?${params}`;
  }

  return (
    <nav aria-label="Flexible dates" className="grid gap-2">
      <p className="m-0 text-sm text-muted">Flexible dates: lowest Economy fare per day{failed ? ' (fares unavailable right now)' : ''}</p>
      <ul className="m-0 grid list-none grid-cols-7 gap-1 p-0 sm:gap-2">
        {days.map(date => {
          const fare = fares?.get(date);
          const chosen = date === departureDate;
          return (
            <li key={date} className="min-w-0">
              <Link
                href={href(date)}
                aria-current={chosen ? 'date' : undefined}
                aria-label={`${dayLabel(date)}, ${fare === undefined ? 'no fare shown' : formatPrice(fare)}${chosen ? ', selected' : ''}`}
                className={`grid gap-0.5 rounded-card border border-border bg-card px-1 py-2 text-center text-xs no-underline sm:text-sm ${chosen ? 'font-bold ring-2 ring-current' : ''}`}
              >
                <span>{dayLabel(date)}</span>
                <span className="text-muted">{fare === undefined ? (fares || failed ? '—' : '…') : formatPrice(fare)}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
