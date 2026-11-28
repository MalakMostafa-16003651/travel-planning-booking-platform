import { notFound } from 'next/navigation';
import { Card } from '@/components/ui/card';
import { FavoriteButton } from '@/features/favorites';

export const dynamic = 'force-dynamic';

type Query = Record<string, string | string[] | undefined>;
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

// Development preview of Osama's FavoriteButton (BON-02), the button Lama and Kiki mount. It uses the real favorites
// API, so sign in as a traveler and pass real ids: /dev/ui/favorites?hotelId=...&itineraryId=...
export default async function FavoritesGalleryPage({ searchParams }: { searchParams: Promise<Query> }) {
  if (process.env.NODE_ENV !== 'development') notFound();
  const query = await searchParams;
  const hotelId = one(query.hotelId);
  const itineraryId = one(query.itineraryId);
  return (
    <div className="stack">
      <h1 className="m-0">Favourites: FavoriteButton</h1>
      <p className="m-0 text-muted">
        <code>{'import { FavoriteButton } from \'@/features/favorites\''}</code> then{' '}
        <code>{'<FavoriteButton target={{ type: \'hotel\', id: hotelId }} name={hotelName} />'}</code>.
      </p>
      <Card className="grid gap-4">
        <div className="grid gap-2">
          <h2 className="m-0 text-base">Hotel {hotelId ?? '(add ?hotelId=)'}</h2>
          {hotelId && <FavoriteButton target={{ type: 'hotel', id: hotelId }} name="Preview hotel" />}
        </div>
        <div className="grid gap-2">
          <h2 className="m-0 text-base">Public itinerary {itineraryId ?? '(add &itineraryId=)'}</h2>
          {itineraryId && <FavoriteButton target={{ type: 'itinerary', id: itineraryId }} name="Preview itinerary" />}
        </div>
      </Card>
    </div>
  );
}
