import type { Itinerary } from './types';

export const DAY_PAGE_SIZE = 10;

export function pageForDay(dayNumber: number): number {
  return Math.max(1, Math.ceil(dayNumber / DAY_PAGE_SIZE));
}

export function getItineraryDayPage(
  itinerary: Pick<Itinerary, 'days' | 'cityGroups'>,
  requestedPage: number,
) {
  const totalPages = pageForDay(itinerary.days.length);
  const page = Math.max(1, Math.min(requestedPage, totalPages));
  const start = (page - 1) * DAY_PAGE_SIZE;
  const visibleIds = new Set(itinerary.days.slice(start, start + DAY_PAGE_SIZE).map(day => day.dayId));
  const groups = itinerary.cityGroups.flatMap(group => {
    const dayIds = group.dayIds.filter(id => visibleIds.has(id));
    // Retain the full stop's dates, subtotal key and first day for hotel search.
    return dayIds.length ? [{ group, dayIds }] : [];
  });

  return { page, totalPages, groups };
}
