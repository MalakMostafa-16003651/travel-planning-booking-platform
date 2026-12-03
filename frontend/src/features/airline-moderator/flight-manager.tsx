'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button, buttonClassName } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { ErrorAlert } from '@/components/ui/error-alert';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { LoadingState } from '@/components/ui/loading-state';
import { Select } from '@/components/ui/select';
import { ApiError, apiClient } from '@/lib/api/client';
import { cabinLabel, formatAirportTime, formatPrice } from '@/lib/flights/format';
import { CABIN_CLASSES, type CabinClass, type Flight, type FlightCabin } from '@/lib/flights/types';
import type { Airline } from './types';

/** FLT-05 (edit times and cabins) and FLT-06 (cancel) for one flight of the signed-in airline. */
export function FlightManager({ flightId, cabinsFailed }: { flightId: string; cabinsFailed?: boolean }) {
  const [flight, setFlight] = useState<Flight | null>(null);
  // The airline of the signed-in moderator. Controls are only shown when it owns this flight.
  const [airlineId, setAirlineId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [dep, setDep] = useState('');
  const [arr, setArr] = useState('');
  const [busy, setBusy] = useState(false);

  const apply = useCallback((f: Flight) => {
    setFlight(f); setDep(f.departureLocalDateTime.slice(0, 16)); setArr(f.arrivalLocalDateTime.slice(0, 16));
  }, []);

  /** Reload the flight only (after a save); the airline does not change. */
  const load = useCallback(async () => {
    try { apply(await apiClient<Flight>(`/flights/${flightId}`)); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not load the flight.'); }
  }, [flightId, apply]);

  useEffect(() => {
    let alive = true;
    Promise.all([apiClient<Flight>(`/flights/${flightId}`), apiClient<Airline>('/airlines/me')])
      .then(([f, mine]) => { if (alive) { apply(f); setAirlineId(mine._id); } })
      .catch(e => { if (alive) setError(e instanceof Error ? e.message : 'Could not load the flight.'); });
    return () => { alive = false; };
  }, [flightId, apply]);

  async function saveTimes(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError(''); setNotice('');
    try {
      await apiClient(`/flights/${flightId}`, { method: 'PATCH', body: JSON.stringify({ departureLocalDateTime: dep, arrivalLocalDateTime: arr }) });
await load();
setNotice('Times updated.');
    } catch (e) { setError(e instanceof ApiError ? e.message : 'Could not update.'); } finally { setBusy(false); }
  }

  async function cancel() {
    await apiClient(`/flights/${flightId}/cancel`, { method: 'POST' });
    await load();
  }

  if (!flight && !error) return <LoadingState label="Loading flight…" />;
  if (!flight || airlineId === null) return <ErrorAlert message={error || 'Could not load your airline.'} />;

  // Another airline's flight is public, so anyone can load it. Only its own airline may manage it.
  if (flight.airlineId !== airlineId) {
    return (
      <Card className="stack md:max-w-3xl">
        <h1 className="m-0">This is not your airline’s flight</h1>
        <p className="m-0 text-sm text-muted">Flight {flight.flightNumber} belongs to another airline, so you cannot edit or cancel it.</p>
        <div><Link href="/moderator/airline/flights" className={buttonClassName('primary')}>Back to your flights</Link></div>
      </Card>
    );
  }

  const editable = flight.status === 'SCHEDULED';
  const missing = CABIN_CLASSES.filter(c => !flight.cabins.some(existing => existing.cabinClass === c));
  return (
    <div className="stack md:max-w-3xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="m-0">{flight.flightNumber} · {flight.departureAirport.code} → {flight.arrivalAirport.code}</h1>
        <Badge tone={flight.status === 'SCHEDULED' ? 'success' : flight.status === 'CANCELLED' ? 'danger' : 'neutral'}>{flight.status}</Badge>
      </div>
      {cabinsFailed && flight.cabins.length === 0 && <ErrorAlert title="Cabins were not saved" message="The flight was created but its cabins could not be added. Use “Add a cabin” below to add them." />}
      {error && <ErrorAlert message={error} />}
      {notice && <p role="status" className="m-0 text-sm">{notice}</p>}
      <Card className="grid gap-4">
        <p className="m-0 text-sm text-muted">
          Now: {formatAirportTime(flight.departureAtUtc, flight.departureAirport.timeZone)} → {formatAirportTime(flight.arrivalAtUtc, flight.arrivalAirport.timeZone)} (each in its airport's local time)
        </p>
        <form onSubmit={saveTimes} className="grid gap-4 sm:grid-cols-2">
          <FormField id="m-dep" label="Departure (local)"><Input type="datetime-local" value={dep} disabled={!editable} onChange={e => setDep(e.target.value)} /></FormField>
          <FormField id="m-arr" label="Arrival (local)"><Input type="datetime-local" value={arr} disabled={!editable} onChange={e => setArr(e.target.value)} /></FormField>
          <div><Button type="submit" disabled={!editable || busy}>Save times</Button></div>
        </form>
      </Card>
      {flight.cabins.map(c => <CabinEditor key={c.cabinId} flightId={flightId} cabin={c} editable={editable} onSaved={load} />)}
      {editable && missing.length > 0 && <AddCabin key={missing.join()} flightId={flightId} missing={missing} onAdded={load} />}
      {editable && (
        <div>
          <ConfirmDialog triggerLabel="Cancel flight" title="Cancel this flight?" description="Passengers with bookings on this flight will be affected. This cannot be undone." confirmLabel="Cancel flight" pendingLabel="Cancelling…" onConfirm={cancel} />
        </div>
      )}
    </div>
  );
}

/** FLT-04: add a cabin class this flight does not have yet (also the way to finish a flight whose cabins failed to save). */
function AddCabin({ flightId, missing, onAdded }: { flightId: string; missing: CabinClass[]; onAdded: () => Promise<void> }) {
  const [cabinClass, setCabinClass] = useState<CabinClass>(missing[0]);
  const [seats, setSeats] = useState('');
  const [price, setPrice] = useState('');
  const [bags, setBags] = useState('1');
  const [weight, setWeight] = useState('23');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  async function add(event: FormEvent) {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (!(Number.isInteger(Number(seats)) && Number(seats) >= 1)) found.seats = 'Whole number, at least 1.';
    if (!(Number(price) > 0)) found.price = 'Price must be above 0.';
    if (!(Number.isInteger(Number(bags)) && Number(bags) >= 0)) found.bags = 'Whole number, 0 or more.';
    if (!(Number(weight) >= 0.1)) found.weight = 'At least 0.1 kg.';
    setErrors(found); setErr(''); setMsg('');
    if (Object.keys(found).length) return;
    setBusy(true);
    try {
      await apiClient(`/flights/${flightId}/cabins`, { method: 'POST', body: JSON.stringify({
        cabins: [{ cabinClass, totalSeats: Number(seats), price: Math.round(Number(price) * 100), baggageAllowanceCount: Number(bags), baggageMaxWeightKg: Number(weight) }],
      }) });
      // Success: the new cabin shows as an editor above. A failed save keeps what was typed so it can be retried.
      setMsg(`${cabinLabel(cabinClass)} added.`);
      setSeats(''); setPrice('');
      await onAdded();
    } catch (e) {
      setErr(e instanceof ApiError ? (e.status === 409 ? 'This flight already has that cabin.' : e.message) : 'Could not add the cabin. Check your connection and try again.');
    } finally { setBusy(false); }
  }

  return (
    <Card>
      <form onSubmit={add} noValidate className="grid gap-4 sm:grid-cols-2" aria-label="Add a cabin">
        <h2 className="m-0 text-base sm:col-span-2">Add a cabin</h2>
        {err && <div className="sm:col-span-2"><ErrorAlert message={err} /></div>}
        <FormField id="ac-class" label="Cabin class">
          <Select value={cabinClass} onChange={e => setCabinClass(e.target.value as CabinClass)}>
            {missing.map(c => <option key={c} value={c}>{cabinLabel(c)}</option>)}
          </Select>
        </FormField>
        <FormField id="ac-seats" label="Total seats" error={errors.seats}><Input type="number" min={1} value={seats} onChange={e => setSeats(e.target.value)} /></FormField>
        <FormField id="ac-price" label="Price per passenger (USD)" error={errors.price}><Input type="number" min={0} step="0.01" value={price} onChange={e => setPrice(e.target.value)} /></FormField>
        <FormField id="ac-bags" label="Free bags" error={errors.bags}><Input type="number" min={0} value={bags} onChange={e => setBags(e.target.value)} /></FormField>
        <FormField id="ac-weight" label="Max weight per bag (kg)" error={errors.weight}><Input type="number" min={0.1} step="0.1" value={weight} onChange={e => setWeight(e.target.value)} /></FormField>
        <div className="flex items-center gap-3 sm:col-span-2"><Button type="submit" disabled={busy}>{busy ? 'Adding…' : 'Add cabin'}</Button>{msg && <span role="status" className="text-sm">{msg}</span>}</div>
      </form>
    </Card>
  );
}

function CabinEditor({ flightId, cabin, editable, onSaved }: { flightId: string; cabin: FlightCabin; editable: boolean; onSaved: () => Promise<void> }) {
  const [seats, setSeats] = useState(String(cabin.totalSeats));
  const [price, setPrice] = useState(String(cabin.price / 100));
  const [bags, setBags] = useState(String(cabin.baggageAllowanceCount));
  const [weight, setWeight] = useState(String(cabin.baggageMaxWeightKg));
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function save(event: FormEvent) {
    event.preventDefault();
    setErr(''); setMsg('');
    if (!(Number(price) > 0)) return setErr('Price must be above 0.');
    setBusy(true);
    try {
      await apiClient(`/flights/${flightId}/cabins/${cabin.cabinId}`, { method: 'PATCH', body: JSON.stringify({
        totalSeats: Number(seats), price: Math.round(Number(price) * 100), baggageAllowanceCount: Number(bags), baggageMaxWeightKg: Number(weight),
      }) });
      await onSaved(); setMsg('Saved.');
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(false); }
  }

  return (
    <Card>
      <form onSubmit={save} className="grid gap-4 sm:grid-cols-2">
        <h2 className="m-0 text-base sm:col-span-2">{cabinLabel(cabin.cabinClass)} <span className="font-normal text-muted">· now {formatPrice(cabin.price)}, {cabin.bookedSeats} booked, {cabin.heldSeats} held</span></h2>
        {err && <div className="sm:col-span-2"><ErrorAlert message={err} /></div>}
        <FormField id={`s-${cabin.cabinId}`} label="Total seats"><Input type="number" min={1} value={seats} disabled={!editable} onChange={e => setSeats(e.target.value)} /></FormField>
        <FormField id={`p-${cabin.cabinId}`} label="Price (USD)"><Input type="number" min={0} step="0.01" value={price} disabled={!editable} onChange={e => setPrice(e.target.value)} /></FormField>
        <FormField id={`b-${cabin.cabinId}`} label="Free bags"><Input type="number" min={0} value={bags} disabled={!editable} onChange={e => setBags(e.target.value)} /></FormField>
        <FormField id={`w-${cabin.cabinId}`} label="Max kg per bag"><Input type="number" min={0.1} step="0.1" value={weight} disabled={!editable} onChange={e => setWeight(e.target.value)} /></FormField>
        <div className="flex items-center gap-3 sm:col-span-2"><Button type="submit" disabled={!editable || busy}>Save cabin</Button>{msg && <span role="status" className="text-sm">{msg}</span>}</div>
      </form>
    </Card>
  );
}
