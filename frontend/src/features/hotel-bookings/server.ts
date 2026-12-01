import 'server-only';
import { cookies } from 'next/headers';
import type { AvailableRoom, HotelDetail } from '@/features/hotels/hotel-detail/types';
import type { HotelSelection, Page } from '@/features/hotels/hotel-search/types';
import type { Review } from '@/features/reviews';
import { authCookies, backendUrl } from '@/lib/api/upstream';
import { sameStay } from './selection';
import type { HotelBooking, HotelBookingGroup, HotelBookingPage } from './types';

const TIMEOUT_MS = 15_000;
/** Lists are 10 per page; a traveler with more than 50 upcoming stays is not searched further. */
const MAX_LIST_PAGES = 5;
/** Available rooms come 10 per page; a selection has at most 10 rooms, but they can be on any page. */
const MAX_ROOM_PAGES = 20;

export type Loaded<T> =
  | { kind: 'ok'; data: T }
  | { kind: 'unauthenticated' }
  | { kind: 'forbidden' }
  | { kind: 'not-found' }
  | { kind: 'error'; message: string };

/**
 * Reads with the traveler's own cookies, never cached and never shared between requests. Public hotel reads
 * forward them as well, the same as Lama's hotel page, so the backend decides what this viewer may see.
 */
async function load<T>(path: string, failure: string): Promise<Loaded<T>> {
  const jar = await cookies();
  let response: Response;
  try {
    response = await fetch(new URL(`/api${path}`, backendUrl()), {
      headers: { Cookie: authCookies(jar.toString()) }, cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return { kind: 'error', message: 'The booking service is not responding. Please try again.' };
  }
  if (response.status === 401) return { kind: 'unauthenticated' };
  if (response.status === 403) return { kind: 'forbidden' };
  if (response.status === 404) return { kind: 'not-found' };
  if (!response.ok) return { kind: 'error', message: failure };
  return { kind: 'ok', data: await response.json() as T };
}

/** GET /api/hotels/:id without dates: the profile, times and cancellation tiers (Lama's HTL-02 endpoint). */
export function loadHotel(hotelId: string): Promise<Loaded<HotelDetail>> {
  return load(`/hotels/${encodeURIComponent(hotelId)}`, 'This hotel could not be loaded. Please try again.');
}

/**
 * The chosen rooms, read fresh from GET /api/hotels/:id/rooms/available (HTL-15) for the stay, so the page shows
 * today's price and capacity and notices a room that is no longer free. Without `guests` the backend applies no
 * capacity filter: guests are assigned per room on this page. Returns the rooms in the selection's order, or
 * `missing` with the ids that are not free any more.
 */
export async function loadSelectedRooms(selection: HotelSelection): Promise<Loaded<{ rooms: AvailableRoom[]; missing: string[] }>> {
  const wanted = new Set(selection.roomIds);
  const found = new Map<string, AvailableRoom>();
  for (let page = 1; page <= MAX_ROOM_PAGES; page += 1) {
    const query = new URLSearchParams({ checkIn: selection.checkIn, checkOut: selection.checkOut, page: String(page) });
    const result = await load<Page<AvailableRoom>>(`/hotels/${encodeURIComponent(selection.hotelId)}/rooms/available?${query}`, 'The rooms could not be loaded. Please try again.');
    if (result.kind !== 'ok') return result;
    for (const room of result.data.items) if (wanted.has(room.roomId.toLowerCase())) found.set(room.roomId.toLowerCase(), room);
    if (found.size === wanted.size || page >= result.data.totalPages) break;
  }
  const rooms = selection.roomIds.flatMap(id => found.get(id) ?? []);
  return { kind: 'ok', data: { rooms, missing: selection.roomIds.filter(id => !found.has(id)) } };
}

const OBJECT_ID = /^[a-f\d]{24}$/i;

/** GET /api/hotel-bookings/:id (HTL-20). A malformed id is treated as not found, like another traveler's booking. */
export async function loadBooking(id: string): Promise<Loaded<HotelBooking>> {
  if (!OBJECT_ID.test(id)) return { kind: 'not-found' };
  return load(`/hotel-bookings/${encodeURIComponent(id)}`, 'This reservation could not be loaded. Please try again.');
}

/**
 * GET /api/hotel-bookings/:id/review (HTL-23, approved in issue #141): the traveler's own review of this exact
 * reservation, or null when it has none (404).
 */
export async function loadOwnReview(hotelBookingId: string): Promise<Loaded<Review | null>> {
  const result = await load<Review>(`/hotel-bookings/${encodeURIComponent(hotelBookingId)}/review`, 'Your review could not be loaded.');
  return result.kind === 'not-found' ? { kind: 'ok', data: null } : result;
}

export function loadBookings(group: HotelBookingGroup, page = 1): Promise<Loaded<HotelBookingPage>> {
  return load(`/hotel-bookings?group=${group}&page=${page}`, 'Your hotel reservations could not be loaded. Please try again.');
}

/**
 * A live hold on exactly these rooms. The traveler's own hold blocks the rooms too, so a second hold would be
 * refused with 409; the page offers to continue the existing one instead.
 */
export async function findLiveHold(selection: HotelSelection, now: Date): Promise<HotelBooking | null> {
  for (let page = 1; page <= MAX_LIST_PAGES; page += 1) {
    const result = await loadBookings('UPCOMING', page);
    if (result.kind !== 'ok') return null;
    const match = result.data.items.find(booking => booking.status === 'PENDING'
      && !!booking.holdExpiresAt && new Date(booking.holdExpiresAt) > now && sameStay(booking, selection));
    if (match) return match;
    if (page * result.data.pageSize >= result.data.total) return null;
  }
  return null;
}
