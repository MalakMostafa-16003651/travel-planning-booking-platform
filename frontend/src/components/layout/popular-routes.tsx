import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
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

/** A date a week from the server's today, so the search shows bookable flights rather than an empty form. */
function inAWeek(): string {
  return new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
}

export function PopularRoutes() {
  const departureDate = inAWeek();
  return (
    <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-4 p-0">
      {routes.map(route => (
        <li key={`${route.from}-${route.to}`}>
          <Link
            href={`/flights?${criteriaToParams({ departureAirportCode: route.from, arrivalAirportCode: route.to, departureDate, adults: 1 })}`}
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
