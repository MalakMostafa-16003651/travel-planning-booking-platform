'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { ErrorAlert } from '@/components/ui/error-alert';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { LoadingState } from '@/components/ui/loading-state';
import { PLATFORM_CURRENCY } from '@/config/currency';
import { ApiError, apiClient } from '@/lib/api/client';
import { cabinLabel, formatAirportTime, formatPrice } from '@/lib/flights/format';
import type { Flight, FlightCabin } from '@/lib/flights/types';
import { buildCabinPayload, CabinFields, createCabinDrafts, validateCabins } from './cabin-fields';
import type { Airline } from './types';

/** FLT-05 (edit times and cabins) and FLT-06 (cancel) for one flight. */
export function FlightManager({ flightId, cabinsFailed }: { flightId: string; cabinsFailed?: boolean }) {
  const [flight, setFlight] = useState<Flight | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [dep, setDep] = useState('');
  const [arr, setArr] = useState('');
  const [busy, setBusy] = useState(false);

  /** Reloads the flight. Resolves true when it worked and false when it failed (the error is then shown). */
  const load = useCallback(async (): Promise<boolean> => {
    try {
      const [assignedAirline, detail] = await Promise.all([
        apiClient<Airline>('/airlines/me'),
        apiClient<Flight>(`/flights/${flightId}`),
      ]);
      if (detail.airlineId !== assignedAirline._id) {
        throw new Error('Flight not found for your airline.');
      }
      setFlight(detail);
      setDep(detail.departureLocalDateTime.slice(0, 16));
      setArr(detail.arrivalLocalDateTime.slice(0, 16));
      return true;
    } catch (e) {
      setFlight(null);
      setError(e instanceof Error ? e.message : 'Could not load the flight.');
      return false;
    }
  }, [flightId]);
  useEffect(() => { void load(); }, [load]);

  async function saveTimes(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError(''); setNotice('');
    try {
      // The PATCH answers with the stored record, not the public flight, so it is not used for display: reload instead.
      await apiClient(`/flights/${flightId}`, { method: 'PATCH', body: JSON.stringify({ departureLocalDateTime: dep, arrivalLocalDateTime: arr }) });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not update.');
      setBusy(false);
      return;
    }
    // The times are saved. Only say so when the page could also show them again.
    if (await load()) setNotice('Times updated.');
    else setError('Your times were saved, but the page could not refresh. Reload the page to see them.');
    setBusy(false);
  }

  async function cancel() {
    await apiClient(`/flights/${flightId}/cancel`, { method: 'POST' });
    await load();
  }

  if (!flight && !error) return <LoadingState label="Loading flight…" />;
  if (!flight) return <ErrorAlert message={error} />;
  const editable = flight.status === 'SCHEDULED';
  const canAddCabins = editable && flight.cabins.length === 0;
  return (
    <div className="stack md:max-w-3xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="m-0">{flight.flightNumber} · {flight.departureAirport.code} → {flight.arrivalAirport.code}</h1>
        <Badge tone={flight.status === 'SCHEDULED' ? 'success' : flight.status === 'CANCELLED' ? 'danger' : 'neutral'}>{flight.status}</Badge>
      </div>
      {cabinsFailed && canAddCabins && <ErrorAlert title="Cabins were not saved" message="The flight was created. Add its cabins below." />}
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
      {canAddCabins && <AddCabinsForm flightId={flightId} onSaved={load} />}
      {flight.cabins.map(c => <CabinEditor key={c.cabinId} flightId={flightId} cabin={c} editable={editable} onSaved={load} />)}
      {editable && (
        <div>
          <ConfirmDialog triggerLabel="Cancel flight" title="Cancel this flight?" description="Passengers with bookings on this flight will be affected. This cannot be undone." confirmLabel="Cancel flight" pendingLabel="Cancelling…" onConfirm={cancel} />
        </div>
      )}
    </div>
  );
}

function AddCabinsForm({ flightId, onSaved }: { flightId: string; onSaved: () => Promise<boolean> }) {
  const [cabins, setCabins] = useState(createCabinDrafts);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const found = validateCabins(cabins);
    setErrors(found);
    setError('');
    if (Object.keys(found).length) return;
    setBusy(true);
    try {
      await apiClient(`/flights/${flightId}/cabins`, {
        method: 'POST',
        body: JSON.stringify(buildCabinPayload(cabins)),
      });
      await onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save cabins.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="stack">
      {error && <ErrorAlert message={error} />}
      <CabinFields cabins={cabins} errors={errors} onChange={setCabins} />
      <div><Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save cabins'}</Button></div>
    </form>
  );
}

function CabinEditor({ flightId, cabin, editable, onSaved }: { flightId: string; cabin: FlightCabin; editable: boolean; onSaved: () => Promise<boolean> }) {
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
      // "Saved." only when the page could also reload the cabin; otherwise the page shows the reload error.
      if (await onSaved()) setMsg('Saved.');
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(false); }
  }

  return (
    <Card>
      <form onSubmit={save} className="grid gap-4 sm:grid-cols-2">
        <h2 className="m-0 text-base sm:col-span-2">{cabinLabel(cabin.cabinClass)} <span className="font-normal text-muted">· now {formatPrice(cabin.price)}, {cabin.bookedSeats} booked, {cabin.heldSeats} held</span></h2>
        {err && <div className="sm:col-span-2"><ErrorAlert message={err} /></div>}
        <FormField id={`s-${cabin.cabinId}`} label="Total seats"><Input type="number" min={1} value={seats} disabled={!editable} onChange={e => setSeats(e.target.value)} /></FormField>
        <FormField id={`p-${cabin.cabinId}`} label={`Price (${PLATFORM_CURRENCY})`}><Input type="number" min={0} step="0.01" value={price} disabled={!editable} onChange={e => setPrice(e.target.value)} /></FormField>
        <FormField id={`b-${cabin.cabinId}`} label="Free bags"><Input type="number" min={0} value={bags} disabled={!editable} onChange={e => setBags(e.target.value)} /></FormField>
        <FormField id={`w-${cabin.cabinId}`} label="Max kg per bag"><Input type="number" min={0.1} step="0.1" value={weight} disabled={!editable} onChange={e => setWeight(e.target.value)} /></FormField>
        <div className="flex items-center gap-3 sm:col-span-2"><Button type="submit" disabled={!editable || busy}>Save cabin</Button>{msg && <span role="status" className="text-sm">{msg}</span>}</div>
      </form>
    </Card>
  );
}
