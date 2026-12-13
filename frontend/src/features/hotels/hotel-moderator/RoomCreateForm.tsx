"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { ErrorAlert } from "@/components/ui/error-alert";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { PLATFORM_CURRENCY } from "@/config/currency";
import { ApiError, apiClient } from "@/lib/api/client";

export interface RoomCreateFormProps {
  hotelId: string;
}

export function RoomCreateForm({ hotelId }: RoomCreateFormProps) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [type, setType] = useState("");
  const [beds, setBeds] = useState("1");
  const [capacity, setCapacity] = useState("2");
  const [price, setPrice] = useState("100");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  function validate() {
    const found: Record<string, string> = {};
    const wholeAtLeastOne = (value: string) => /^\d+$/.test(value.trim()) && Number(value) >= 1;
    if (!name.trim()) found.name = "Enter a room name.";
    else if (name.trim().length > 120) found.name = "Use 120 characters or fewer.";
    if (!type.trim()) found.type = "Enter a room type, for example Deluxe.";
    else if (type.trim().length > 80) found.type = "Use 80 characters or fewer.";
    if (!wholeAtLeastOne(beds)) found.beds = "Enter a whole number of at least 1.";
    if (!wholeAtLeastOne(capacity)) found.capacity = "Enter a whole number of guests, at least 1.";
    if (!/^\d+(\.\d{1,2})?$/.test(price.trim()) || Number(price) <= 0) found.price = "Enter a price above 0, with at most 2 decimal places.";
    return found;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const found = validate();
    setErrors(found);
    setError("");
    if (Object.keys(found).length) return;
    setSaving(true);
    try {
      await apiClient(`/hotels/${hotelId}/rooms`, {
        method: "POST",
        body: JSON.stringify({ name: name.trim(), type: type.trim(), beds: Number(beds), capacity: Number(capacity), pricePerNight: Math.round(Number(price) * 100) }),
      });
      router.push("/moderator/hotel/rooms");
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "Could not create this room.");
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="stack">
      {error && <ErrorAlert message={error} title="Could not create room" />}
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField id="rc-name" label="Room name" hint="Unique within your hotel." error={errors.name}><Input value={name} maxLength={120} onChange={e => setName(e.target.value)} required /></FormField>
        <FormField id="rc-type" label="Type" hint="e.g. Deluxe, Suite, Standard" error={errors.type}><Input value={type} maxLength={80} onChange={e => setType(e.target.value)} required /></FormField>
        <FormField id="rc-beds" label="Beds" error={errors.beds}><Input type="number" min={1} step={1} inputMode="numeric" value={beds} onChange={e => setBeds(e.target.value)} /></FormField>
        <FormField id="rc-capacity" label="Max occupancy" error={errors.capacity}><Input type="number" min={1} step={1} inputMode="numeric" value={capacity} onChange={e => setCapacity(e.target.value)} /></FormField>
        <FormField id="rc-price" label={`Price per night (${PLATFORM_CURRENCY})`} error={errors.price}><Input type="number" min={0.01} step={0.01} inputMode="decimal" value={price} onChange={e => setPrice(e.target.value)} /></FormField>
      </div>
      <div><Button type="submit" disabled={saving}>{saving ? "Creating…" : "Add room"}</Button></div>
    </form>
  );
}
