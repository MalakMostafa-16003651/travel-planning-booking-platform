// Wire types for backend/src/favorites (FavoriteDto, FavoritePageDto, CreateFavoriteDto). BON-02.

export type FavoriteTargetType = 'hotel' | 'itinerary';

/** What FavoriteButton is given by the page that mounts it. */
export interface FavoriteTarget {
  type: FavoriteTargetType;
  /** hotelId or itineraryId. */
  id: string;
}

/** Public preview of a saved hotel; only sent while the hotel is active. */
export interface FavoriteHotel {
  hotelId: string;
  name: string;
  city: string;
  countryCode: string;
}

/** Public preview of a saved itinerary; only sent while it is public and visible. */
export interface FavoriteItinerary {
  itineraryId: string;
  title: string;
  countries: string[];
  cities: string[];
  startDate: string;
  endDate?: string;
  dayCount: number;
  currency: string;
}

export interface Favorite {
  favoriteId: string;
  userId: string;
  hotelId?: string;
  itineraryId?: string;
  /** False when the target is deactivated, hidden, private or its author deactivated: no content is sent then. */
  available: boolean;
  hotel?: FavoriteHotel;
  itinerary?: FavoriteItinerary;
  createdAt: string;
  updatedAt: string;
}

/** GET /api/favorites: newest first, 10 per page. Optional type=hotel|itinerary; omitted type keeps the mixed list. */
export interface FavoritePage {
  items: Favorite[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

/** POST /api/favorites: exactly one of the two ids. */
export type CreateFavoriteRequest = { hotelId: string } | { itineraryId: string };

export function targetOf(favorite: Favorite): FavoriteTarget | null {
  if (favorite.hotelId) return { type: 'hotel', id: favorite.hotelId };
  if (favorite.itineraryId) return { type: 'itinerary', id: favorite.itineraryId };
  return null;
}

export function targetKey(target: FavoriteTarget): string {
  return `${target.type}:${target.id.toLowerCase()}`;
}
