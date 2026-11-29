// Lama's room selection handoff (docs/m2/ROUTES_AND_HANDOFFS.md, "Lama hotel room selection; Osama"):
// /bookings/hotels/new?selection=<encoded JSON HotelSelection>. The URL is user-editable, so every field
// is checked here before anything is loaded. The backend checks everything again when the hold is made.

import { compareDateOnly, isValidDateOnly } from '@/features/hotels/date-only';
import type { HotelSelection } from '@/features/hotels/hotel-search/types';
import type { HotelBooking } from './types';

const OBJECT_ID = /^[a-f\d]{24}$/i;
/** backend/src/hotel-bookings/dto/create-hotel-booking.dto.ts MAX_ROOMS_PER_BOOKING. */
export const MAX_ROOMS_PER_BOOKING = 10;
/** The DTO's per-field safety bound for adults and for children per room. */
export const MAX_GUESTS_PER_FIELD = 20;
const MAX_SELECTION_LENGTH = 4000;

export const NEW_BOOKING_PATH = '/bookings/hotels/new';

function isWhole(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

/** Null when the selection is missing or malformed. Dates are checked for shape and order only. */
export function parseSelection(raw: string | undefined): HotelSelection | null {
  if (!raw || raw.length > MAX_SELECTION_LENGTH) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { hotelId, roomIds, checkIn, checkOut, adults, childrenAges } = value as Record<string, unknown>;
  if (typeof hotelId !== 'string' || !OBJECT_ID.test(hotelId)) return null;
  if (!Array.isArray(roomIds) || roomIds.length < 1 || roomIds.length > MAX_ROOMS_PER_BOOKING) return null;
  if (!roomIds.every(id => typeof id === 'string' && OBJECT_ID.test(id))) return null;
  const ids = (roomIds as string[]).map(id => id.toLowerCase());
  if (new Set(ids).size !== ids.length) return null;
  if (typeof checkIn !== 'string' || typeof checkOut !== 'string' || !isValidDateOnly(checkIn) || !isValidDateOnly(checkOut)) return null;
  if (compareDateOnly(checkOut, checkIn) <= 0) return null;
  // Missing guest counts fall back to one adult: they only prefill the form, the traveler assigns guests here.
  const adultCount = adults === undefined ? 1 : adults;
  if (!isWhole(adultCount, 0, MAX_GUESTS_PER_FIELD * MAX_ROOMS_PER_BOOKING)) return null;
  const ages = childrenAges === undefined ? [] : childrenAges;
  if (!Array.isArray(ages) || ages.length > MAX_GUESTS_PER_FIELD * MAX_ROOMS_PER_BOOKING || !ages.every(age => isWhole(age, 0, 17))) return null;
  return { hotelId: hotelId.toLowerCase(), roomIds: ids, checkIn, checkOut, adults: adultCount, childrenAges: ages as number[] };
}

/** Same hotel, same dates and exactly the same rooms. */
export function sameStay(booking: HotelBooking, selection: Pick<HotelSelection, 'hotelId' | 'checkIn' | 'checkOut' | 'roomIds'>): boolean {
  const rooms = new Set(booking.rooms.map(room => room.roomId.toLowerCase()));
  return booking.hotelId.toLowerCase() === selection.hotelId
    && booking.checkIn === selection.checkIn && booking.checkOut === selection.checkOut
    && rooms.size === selection.roomIds.length && selection.roomIds.every(id => rooms.has(id));
}

/** This page again, for sign-in return (ACC-10) and email verification. */
export function selectionHref(selection: HotelSelection): string {
  return `${NEW_BOOKING_PATH}?selection=${encodeURIComponent(JSON.stringify(selection))}`;
}

/** Back to Lama's hotel page with the same stay, so the traveler can choose rooms again. */
export function hotelHref(selection: Pick<HotelSelection, 'hotelId' | 'checkIn' | 'checkOut' | 'adults' | 'childrenAges'>): string {
  const guests = Math.max(1, selection.adults + selection.childrenAges.length);
  const query = new URLSearchParams({ checkIn: selection.checkIn, checkOut: selection.checkOut, guests: String(guests) });
  return `/hotels/${encodeURIComponent(selection.hotelId)}?${query}`;
}
