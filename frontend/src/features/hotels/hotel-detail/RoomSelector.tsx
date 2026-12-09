"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Plus, Trash2 } from "lucide-react";
import { Pagination, pageHref } from "@/components/data-table";
import { Button, buttonClassName } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { MAX_ROOMS_PER_BOOKING } from "@/features/hotel-bookings/selection";
import { formatHotelPrice } from "../hotel-search/format";
import type { HotelSelection, Page } from "../hotel-search/types";
import type { AvailableRoom } from "./types";

export interface RoomSelectorProps {
  hotelId: string;
  rooms: Page<AvailableRoom>;
  checkIn: string;
  checkOut: string;
  initialGuests: number;
  /** Osama's booking page; adjust once he confirms the final route. */
  bookingHref?: string;
}

type SelectedRoom = Pick<AvailableRoom, "roomId" | "name" | "totalStayPrice" | "currency">;

function readRoomDraft(storageKey: string): SelectedRoom[] {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(storageKey) ?? "[]");
    if (!Array.isArray(value) || value.length > MAX_ROOMS_PER_BOOKING) return [];
    return value.filter((room): room is SelectedRoom => room !== null
      && typeof room === "object"
      && typeof room.roomId === "string" && /^[a-f0-9]{24}$/i.test(room.roomId)
      && typeof room.name === "string"
      && Number.isSafeInteger(room.totalStayPrice) && room.totalStayPrice >= 0
      && typeof room.currency === "string" && /^[A-Z]{3}$/.test(room.currency));
  } catch {
    return [];
  }
}

export function RoomSelector({ hotelId, rooms, checkIn, checkOut, initialGuests, bookingHref = "/bookings/hotels/new" }: RoomSelectorProps) {
  const [selected, setSelected] = useState<SelectedRoom[]>([]);
  const [adults, setAdults] = useState(Math.max(1, initialGuests));
  const [childrenAges, setChildrenAges] = useState<number[]>([]);

  // The draft is scoped to this hotel and these dates in the current browser tab.
  // The booking page rechecks the live price and availability before creating any hold.
  const storageKey = "hotel-room-draft:" + JSON.stringify([hotelId, checkIn, checkOut]);
  useEffect(() => { setSelected(readRoomDraft(storageKey)); }, [storageKey]);

  if (rooms.total === 0) {
    return <EmptyState title="No rooms available" description="Try different dates, fewer guests, or another hotel." />;
  }

  const selectedRooms = selected.map(picked => rooms.items.find(room => room.roomId === picked.roomId) ?? picked);
  const selectedIds = new Set(selectedRooms.map(room => room.roomId));
  const total = selectedRooms.reduce((sum, room) => sum + room.totalStayPrice, 0);
  const atRoomLimit = selectedRooms.length >= MAX_ROOMS_PER_BOOKING;
  // Capacity of the picked rooms, when this page knows it, so a too-small choice is caught here.
  const capacityKnown = selectedRooms.every(room => "capacity" in room && typeof room.capacity === "number");
  const capacity = selectedRooms.reduce((sum, room) => sum + ("capacity" in room && typeof room.capacity === "number" ? room.capacity : 0), 0);
  const guests = adults + childrenAges.length;
  const overCapacity = capacityKnown && guests > capacity;
  const stayQuery = { checkIn, checkOut, guests: String(initialGuests) };

  function toggle(room: SelectedRoom) {
    const next = selectedIds.has(room.roomId)
      ? selectedRooms.filter(picked => picked.roomId !== room.roomId)
      : [...selectedRooms, { roomId: room.roomId, name: room.name, totalStayPrice: room.totalStayPrice, currency: room.currency }];
    if (next.length > MAX_ROOMS_PER_BOOKING) return;
    setSelected(next);
    try { sessionStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* paging still works in the current view */ }
  }

  function updateChild(index: number, age: number) {
    setChildrenAges(current => current.map((value, i) => (i === index ? Math.max(0, Math.min(17, age)) : value)));
  }

  function bookingUrl(): string {
    const selection: HotelSelection = { hotelId, roomIds: selectedRooms.map(room => room.roomId), checkIn, checkOut, adults, childrenAges };
    return `${bookingHref}?selection=${encodeURIComponent(JSON.stringify(selection))}`;
  }

  return (
    <div className="stack">
      <div className="grid gap-3">
        {rooms.items.map(room => (
          <label
            key={room.roomId}
            className={`flex cursor-pointer items-center justify-between gap-4 rounded-card border p-4 ${selectedIds.has(room.roomId) ? "border-primary bg-primary/5" : "border-border bg-card"}`}
          >
            <span className="flex items-start gap-3">
              <input type="checkbox" checked={selectedIds.has(room.roomId)} disabled={atRoomLimit && !selectedIds.has(room.roomId)} onChange={() => toggle(room)} className="mt-1 size-4" />
              <span className="grid gap-1">
                <span className="font-semibold text-ink">{room.name}</span>
                <span className="text-sm text-muted">{room.type ?? "Room"} · {room.beds ?? "—"} bed(s) · up to {room.capacity} guests</span>
              </span>
            </span>
            <span className="text-right">
              <span className="block font-semibold text-ink">{formatHotelPrice(room.totalStayPrice, room.currency)}</span>
              <span className="block text-sm text-muted">{formatHotelPrice(room.pricePerNight, room.currency)}/night</span>
            </span>
          </label>
        ))}
      </div>
      <Pagination
        page={rooms.page}
        totalPages={rooms.totalPages}
        total={rooms.total}
        pageSize={rooms.pageSize}
        label="Available room pages"
        hrefForPage={page => pageHref("/hotels/" + encodeURIComponent(hotelId), stayQuery, page, "roomPage") + "#hotel-rooms-heading"}
      />
      {selectedRooms.length > 0 && (
        <Card className="grid gap-4">
          <h3 className="m-0">Who&apos;s staying</h3>
          <ul aria-label="Selected rooms" className="m-0 grid list-none gap-2 p-0 text-sm">
            {selectedRooms.map(room => (
              <li key={room.roomId} className="flex items-center justify-between gap-3">
                <span>{room.name}</span>
                <Button variant="secondary" aria-label={"Remove " + room.name + " from selection"} onClick={() => toggle(room)}>Remove</Button>
              </li>
            ))}
          </ul>
          {atRoomLimit && <p role="status" className="m-0 text-sm text-muted">You can book up to {MAX_ROOMS_PER_BOOKING} rooms at once.</p>}
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField id="rs-adults" label="Adults">
              <Input type="number" min={1} max={50} value={adults} onChange={event => setAdults(Math.max(1, Math.trunc(Number(event.target.value)) || 1))} />
            </FormField>
            <div className="grid gap-2">
              <p className="m-0 text-sm font-semibold text-ink">Children (0–17)</p>
              {childrenAges.map((age, index) => (
                <div key={index} className="flex items-center gap-2">
                  <Input type="number" min={0} max={17} value={age} onChange={event => updateChild(index, Math.trunc(Number(event.target.value)) || 0)} />
                  <button type="button" onClick={() => setChildrenAges(current => current.filter((_, i) => i !== index))} aria-label={`Remove child ${index + 1}`} className="text-muted hover:text-danger">
                    <Trash2 size={16} aria-hidden="true" />
                  </button>
                </div>
              ))}
              <Button variant="secondary" onClick={() => setChildrenAges(current => [...current, 0])}><Plus size={16} aria-hidden="true" />Add a child</Button>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
            <div>
              <p className="m-0 text-sm text-muted">{selectedRooms.length} room{selectedRooms.length === 1 ? "" : "s"} selected</p>
              <p className="m-0 text-xl font-semibold text-ink">{formatHotelPrice(total, selectedRooms[0].currency)} total</p>
            </div>
            {overCapacity
              ? <Button disabled>Continue to booking</Button>
              : <Link href={bookingUrl()} className={buttonClassName("primary")}>Continue to booking</Link>}
          </div>
          {overCapacity && (
            <p role="alert" className="m-0 text-sm text-danger">
              The {selectedRooms.length === 1 ? "room you picked holds" : "rooms you picked hold"} up to {capacity} {capacity === 1 ? "guest" : "guests"}, but {guests} are staying. Add another room or change the number of guests.
            </p>
          )}
        </Card>
      )}
    </div>
  );
}
