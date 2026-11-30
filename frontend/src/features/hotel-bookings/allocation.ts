// HTL-16 guest rules, mirrored from HotelBookingsService.hold so the traveler sees them inline before the
// request. The backend stays the authority and repeats every check.

import type { AvailableRoom } from '@/features/hotels/hotel-detail/types';
import { MAX_GUESTS_PER_FIELD } from './selection';
import type { HotelBookingRoomRequest } from './types';

/** One room's guests while the form is being edited. A new child has no age until one is chosen. */
export interface RoomDraft {
  roomId: string;
  adults: number;
  childrenAges: (number | null)[];
}

export interface AllocationErrors {
  /** Errors for the whole reservation, such as "at least one adult". */
  general: string[];
  /** Per room, keyed by roomId. */
  rooms: Record<string, string[]>;
}

export const NO_ERRORS: AllocationErrors = { general: [], rooms: {} };

export function hasErrors(errors: AllocationErrors): boolean {
  return errors.general.length > 0 || Object.values(errors.rooms).some(list => list.length > 0);
}

export function guestsIn(draft: RoomDraft): number {
  return draft.adults + draft.childrenAges.length;
}

/**
 * Spreads the guests from the selection over the chosen rooms: one adult per room first, then the other
 * adults and the children wherever there is space. Guests that do not fit go to the roomiest room, where
 * the capacity error tells the traveler to move them or choose another room.
 */
export function initialDrafts(rooms: AvailableRoom[], adults: number, childrenAges: number[]): RoomDraft[] {
  const drafts: RoomDraft[] = rooms.map(room => ({ roomId: room.roomId, adults: 0, childrenAges: [] }));
  const free = (index: number) => rooms[index].capacity - guestsIn(drafts[index]);
  const roomiest = () => rooms.reduce((best, room, index) => (room.capacity > rooms[best].capacity ? index : best), 0);
  const place = (add: (draft: RoomDraft) => void) => {
    const index = drafts.findIndex((_, position) => free(position) > 0);
    add(drafts[index >= 0 ? index : roomiest()]);
  };

  let adultsLeft = adults;
  for (let index = 0; index < drafts.length && adultsLeft > 0; index += 1) {
    drafts[index].adults += 1;
    adultsLeft -= 1;
  }
  for (; adultsLeft > 0; adultsLeft -= 1) place(draft => { draft.adults += 1; });
  for (const age of childrenAges) place(draft => { draft.childrenAges.push(age); });
  return drafts;
}

export function validateDrafts(drafts: RoomDraft[], rooms: AvailableRoom[]): AllocationErrors {
  const errors: AllocationErrors = { general: [], rooms: {} };
  const add = (roomId: string, message: string) => { (errors.rooms[roomId] ??= []).push(message); };
  if (drafts.reduce((sum, draft) => sum + draft.adults, 0) < 1) errors.general.push('At least one adult is required for the reservation.');
  drafts.forEach((draft, index) => {
    const room = rooms[index];
    const guests = guestsIn(draft);
    if (guests < 1) add(draft.roomId, 'Each room needs at least one guest. Add a guest or go back and remove this room.');
    if (guests > room.capacity) add(draft.roomId, `${room.name} holds at most ${room.capacity} ${room.capacity === 1 ? 'guest' : 'guests'}. Move a guest to another room.`);
    if (draft.adults > MAX_GUESTS_PER_FIELD) add(draft.roomId, `At most ${MAX_GUESTS_PER_FIELD} adults per room.`);
    if (draft.childrenAges.some(age => age === null)) add(draft.roomId, 'Choose an age (0-17) for every child.');
  });
  return errors;
}

export function toRequestRooms(drafts: RoomDraft[]): HotelBookingRoomRequest[] {
  return drafts.map(draft => ({ roomId: draft.roomId, adults: draft.adults, childrenAges: draft.childrenAges.map(age => age ?? 0) }));
}

/**
 * Places the backend's 400 field errors (`rooms`, `rooms.1`, `rooms.1.adults`, `checkIn`...) next to the right
 * room. Anything that does not name a room is shown for the whole reservation.
 */
export function readServerErrors(fields: Record<string, string[]>, drafts: RoomDraft[]): AllocationErrors {
  const errors: AllocationErrors = { general: [], rooms: {} };
  for (const [path, messages] of Object.entries(fields)) {
    const match = /^rooms\.(\d+)(?:\.|$)/.exec(path);
    const draft = match ? drafts[Number(match[1])] : undefined;
    if (draft) (errors.rooms[draft.roomId] ??= []).push(...messages);
    else errors.general.push(...messages);
  }
  return errors;
}
