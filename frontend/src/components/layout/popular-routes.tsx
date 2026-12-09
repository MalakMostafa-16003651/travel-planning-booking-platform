import 'server-only';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { backendUrl } from '@/lib/api/upstream';
import { criteriaToParams } from '@/lib/flights/format';

// Routes between the seeded reference airports. Each card opens the real search, already filled in.
const routes = [
  { from: 'CAI', to: 'DXB', city: 'Dubai', country: 'United Arab Emirates', tone: '#2b4568' },
  { from: 'CAI', to: 'CDG', city: 'Paris', country: 'France', tone: '#7a5c34' },
  { from: 'CAI', to: 'LHR', city: 'London', country: 'United Kingdom', tone: '#3d5a4c' },
  { from: 'DXB', to: 'HND', city: 'Tokyo', country: 'Japan', tone: '#5e3b4a' },
  { from: 'LHR', to: 'JFK', city: 'New York', country: 'United States', tone: '#33415c' },
  { from: 'CAI', to: 'RUH', city: 'Riyadh', country: 'Saudi Arabia', tone: '#6b5434' },
];

const DAY_MS = 86_400_000;
const isoDate = (offsetDays: number) => new Date(Date.now() + offsetDays * DAY_MS).toISOString().slice(0, 10);

/**
 * The first date with a bookable fare from a week ahead (or, failing that, from tomorrow), so a
 * card never opens an empty search. Falls back to a week ahead when the fare calendar is unavailable.
 */
async function firstFareDate(from: string, to: string): Promise<string> {
  const inAWeek = isoDate(7);
  try {
    const query = new URLSearchParams({ departureAirportCode: from, arrivalAirportCode: to, from: isoDate(1), to: isoDate(14) });
    const response = await fetch(new URL(`/api/flights/search/fares?${query}`, backendUrl()), { next: { revalidate: 300 }, signal: AbortSignal.timeout(3000) });
    if (!response.ok) return inAWeek;
    const fares: unknown = await response.json();
    const dates = Array.isArray(fares)
      ? fares.map(fare => (fare as { date?: unknown })?.date).filter((date): date is string => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date))
      : [];
    return dates.find(date => date >= inAWeek) ?? dates[0] ?? inAWeek;
  } catch {
    return inAWeek;
  }
}

export async function PopularRoutes() {
  const dates = await Promise.all(routes.map(route => firstFareDate(route.from, route.to)));
  return (
    <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-4 p-0">
      {routes.map((route, index) => (
        <li key={`${route.from}-${route.to}`}>
          <Link
            href={`/flights?${criteriaToParams({ departureAirportCode: route.from, arrivalAirportCode: route.to, departureDate: dates[index], adults: 1 })}`}
            className="group grid overflow-hidden rounded-card border border-border bg-card no-underline shadow-card transition-transform motion-safe:hover:-translate-y-0.5"
            aria-label={`Flights from ${route.from} to ${route.city}, ${route.to}`}
          >
            <span aria-hidden="true" className="flex h-28 items-end p-4 text-xs font-semibold uppercase tracking-widest text-white/80" style={{ background: route.tone }}>
              {route.country}
            </span>
            <span className="grid gap-1 px-5 py-4">
              <span className="font-heading text-2xl text-ink">{route.from} → {route.to}</span>
              <span className="flex items-center justify-between gap-2 text-sm text-muted">
                {route.city}
                <ArrowRight size={16} aria-hidden="true" className="text-gold transition-transform group-hover:translate-x-0.5" />
              </span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
