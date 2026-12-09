import { Suspense } from 'react';
import { HomeContent } from '@/components/layout/home-content';
import { PopularRoutes } from '@/components/layout/popular-routes';
import { LoadingState } from '@/components/ui/loading-state';
import { HomeActions } from '@/features/auth/home-actions';
import { BlogStoryPreviews } from '@/features/blog';
import { FlightSearch } from '@/features/flights/flight-search';
import { HotelSearch } from '@/features/hotels/hotel-search/HotelSearch';
import { PublicItinerariesTeaser } from '@/features/itineraries/public-itineraries-teaser';

// Public itinerary and story visibility are checked on each request.
export const dynamic = 'force-dynamic';

function HeroArt() {
  return (
    <svg className="hero-art" viewBox="0 0 560 420" role="presentation" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="hero-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#132c4f" />
          <stop offset="1" stopColor="#2b4568" />
        </linearGradient>
      </defs>
      <rect width="560" height="420" fill="url(#hero-sky)" />
      <circle cx="404" cy="290" r="72" fill="#c9a45c" opacity=".88" />
      <path d="M0 318 L80 288 L140 306 L220 258 L300 300 L380 274 L460 306 L560 278 L560 420 L0 420Z" fill="#0b1f3a" opacity=".7" />
      <path d="M0 360 L120 342 L240 362 L360 338 L480 360 L560 346 L560 420 L0 420Z" fill="#0b1f3a" />
      <path d="M40 200 C160 80, 330 60, 500 130" fill="none" stroke="#f7f4ee" strokeOpacity=".65" strokeWidth="1.5" strokeDasharray="3 6" />
      <path d="M494 122 l12 8 -14 3z" fill="#f7f4ee" />
      <circle cx="40" cy="200" r="5" fill="#c9a45c" />
    </svg>
  );
}

export default function HomePage() {
  return (
    <>
      <section className="hero" aria-labelledby="home-heading">
        <div className="hero-inner">
          <div>
            <p className="eyebrow">Your travel desk</p>
            <h1 id="home-heading">Plan your next trip.</h1>
            <p className="hero-description">Search flights and stays, hold seats while you decide, and get ideas from other travelers’ itineraries and stories.</p>
            <HomeActions />
          </div>
          <HeroArt />
        </div>
      </section>
      <HomeContent
        flightSearch={<FlightSearch variant="home" />}
        routes={
          <Suspense fallback={<LoadingState label="Loading popular routes…" />}>
            <PopularRoutes />
          </Suspense>
        }
        hotelSearch={<HotelSearch variant="home" />}
        itineraries={
          <Suspense fallback={<LoadingState label="Loading public itineraries…" />}>
            <PublicItinerariesTeaser />
          </Suspense>
        }
        stories={
          <Suspense fallback={<LoadingState label="Loading travel stories…" />}>
            <BlogStoryPreviews />
          </Suspense>
        }
      />
    </>
  );
}
