import "server-only";
import { cookies } from "next/headers";
import { authCookies, backendUrl } from "@/lib/api/upstream";
import type { HotelDetail } from "./types";

export interface HotelDetailQuery {
  checkIn?: string;
  checkOut?: string;
}

/**
 * Public endpoint (OptionalAuthGuard), but forwards the viewer's cookies anyway: a signed-in
 * hotel moderator or admin can see a deactivated hotel, same as getServerSession's own pattern.
 *
 * Deliberately never sends the party's total guest count here: the backend's `guests` param
 * filters to rooms whose own capacity covers it alone, but HTL-15's room list is meant to be
 * combined across several rooms (that's what RoomSelector is for) - a party of 4 booking two
 * 2-person rooms would otherwise see no rooms at all, since no single room fits 4 (caught via
 * Osama's #175 peer check). Party size stays a prefill (StayCheckForm/RoomSelector's initial
 * adults value), never a room filter.
 */
export async function getHotelDetail(hotelId: string, query: HotelDetailQuery): Promise<HotelDetail | null> {
  const url = new URL(`/api/hotels/${hotelId}`, backendUrl());
  if (query.checkIn) url.searchParams.set("checkIn", query.checkIn);
  if (query.checkOut) url.searchParams.set("checkOut", query.checkOut);

  const jar = await cookies();
  const response = await fetch(url, {
    headers: { Cookie: authCookies(jar.toString()) },
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("Unable to load this hotel");
  return response.json() as Promise<HotelDetail>;
}
