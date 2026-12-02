'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ErrorAlert } from '@/components/ui/error-alert';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { useAirports } from '@/features/flights/use-airports';
import { ApiError, apiClient } from '@/lib/api/client';
import { cabinLabel } from '@/lib/flights/format';
import { CABIN_CLASSES, type CabinClass, type Flight } from '@/lib/flights/types';

interface CabinDraft { enabled: boolean; totalSeats: string; price: string; bags: string; weight: string }
const emptyCabin = (): CabinDraft => ({ enabled: false, totalSeats: '', price: '', bags: '1', weight: '23' });
const LOCAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/** FLT-03 + FLT-04: create a flight with airport-LOCAL times, then add its cabins. */
export function FlightCreateForm() {
  const router = useRouter();
  const { airports, loading } = useAirports();
  const [flightNumber, setFlightNumber] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [dep, setDep] = useState('');
  const [arr, setArr] = useState('');
  const [cabins, setCabins] = useState<Record<CabinClass, CabinDraft>>({ ECONOMY: { ...emptyCabin(), enabled: true }, PREMIUM_ECONOMY: emptyCabin(), BUSINESS: emptyCabin(), FIRST: emptyCabin() });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const setCabin = (c: CabinClass, patch: Partial<CabinDraft>) => setCabins(prev => ({ ...prev, [c]: { ...prev[c], ...patch } }));

  function validate() {
    const e: Record<string, string> = {};
    if (!/^[A-Z0-9]{2,10}$/.test(flightNumber)) e.flightNumber = 'Use 2–10 capital letters or digits, e.g. MS985.';
    if (!from) e.from = 'Choose a departure airport.';
    if (!to) e.to = 'Choose an arrival airport.'; else if (to === from) e.to = 'Airports must differ.';
    if (!LOCAL.test(dep)) e.dep = 'Enter the local departure date and time.';
    if (!LOCAL.test(arr)) e.arr = 'Enter the local arrival date and time.';
    const chosen = CABIN_CLASSES.filter(c => cabins[c].enabled);
    if (chosen.length === 0) e.cabins = 'Add at least one cabin.';
    for (const c of chosen) {
      const d = cabins[c];
      if (!(Number.isInteger(Number(d.totalSeats)) && Number(d.totalSeats) >= 1)) e[`${c}.seats`] = 'Whole number, at least 1.';
      if (!(Number(d.price) > 0)) e[`${c}.price`] = 'Price must be above 0.';
      if (!(Number.isInteger(Number(d.bags)) && Number(d.bags) >= 0)) e[`${c}.bags`] = 'Whole number, 0 or more.';
      if (!(Number(d.weight) >= 0.1)) e[`${c}.weight`] = 'At least 0.1 kg.';
    }
    return e;
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const found = validate();
    setErrors(found); setError('');
    if (Object.keys(found).length) return;
    setBusy(true);
    let created: Flight | null = null;
    try {
      created = await apiClient<Flight>('/flights', { method: 'POST', body: JSON.stringify({
        flightNumber, departureAirportCode: from, arrivalAirportCode: to, departureLocalDateTime: dep, arrivalLocalDateTime: arr,
      }) });
      await apiClient(`/flights/${created.flightId}/cabins`, { method: 'POST', body: JSON.stringify({
        cabins: CABIN_CLASSES.filter(c => cabins[c].enabled).map(c => ({
          cabinClass: c, totalSeats: Number(cabins[c].totalSeats), price: Math.round(Number(cabins[c].price) * 100),
          baggageAllowanceCount: Number(cabins[c].bags), baggageMaxWeightKg: Number(cabins[c].weight),
        })),
      }) });
      router.push(`/moderator/airline/flights/${created.flightId}`);
    } catch (e) {
      const message = e instanceof ApiError ? e.message : 'Could not create the flight.';
      // The flight may exist without cabins if only step 2 failed: send the moderator to finish it there.
      if (created) router.push(`/moderator/airline/flights/${created.flightId}?cabinsFailed=1`);
      else setError(message);
      setBusy(false);
    }
  }

  const options = airports.map(a => <option key={a.code} value={a.code}>{a.city} ({a.code})</option>);
  return (
    <form onSubmit={submit} noValidate className="stack md:max-w-3xl">
      <h1 className="m-0">Create flight</h1>
      {error && <ErrorAlert message={error} />}
      <Card className="grid gap-4 md:grid-cols-2">
        <FormField id="ff-number" label="Flight number" error={errors.flightNumber}><Input value={flightNumber} maxLength={10} onChange={e => setFlightNumber(e.target.value.toUpperCase())} /></FormField>
        <div className="hidden md:block" />
        <FormField id="ff-from" label="From" error={errors.from}><Select value={from} disabled={loading} onChange={e => setFrom(e.target.value)}><option value="">Select airport</option>{options}</Select></FormField>
        <FormField id="ff-to" label="To" error={errors.to}><Select value={to} disabled={loading} onChange={e => setTo(e.target.value)}><option value="">Select airport</option>{options}</Select></FormField>
        <FormField id="ff-dep" label="Departure (local time at departure airport)" error={errors.dep}><Input type="datetime-local" value={dep} onChange={e => setDep(e.target.value)} /></FormField>
        <FormField id="ff-arr" label="Arrival (local time at arrival airport)" error={errors.arr}><Input type="datetime-local" value={arr} onChange={e => setArr(e.target.value)} /></FormField>
      </Card>
      <section aria-labelledby="cabins-h" className="stack">
        <h2 id="cabins-h" className="m-0">Cabins</h2>
        {errors.cabins && <p role="alert" className="m-0 text-sm text-danger">{errors.cabins}</p>}
        {CABIN_CLASSES.map(c => (
          <Card key={c} className="grid gap-4">
            <label className="flex min-h-11 items-center gap-2 font-semibold text-ink">
              <input type="checkbox" checked={cabins[c].enabled} onChange={e => setCabin(c, { enabled: e.target.checked })} /> {cabinLabel(c)}
            </label>
            {cabins[c].enabled && (
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField id={`${c}-seats`} label="Total seats" error={errors[`${c}.seats`]}><Input type="number" min={1} value={cabins[c].totalSeats} onChange={e => setCabin(c, { totalSeats: e.target.value })} /></FormField>
                <FormField id={`${c}-price`} label="Price per passenger (USD)" error={errors[`${c}.price`]}><Input type="number" min={0} step="0.01" value={cabins[c].price} onChange={e => setCabin(c, { price: e.target.value })} /></FormField>
                <FormField id={`${c}-bags`} label="Free bags" error={errors[`${c}.bags`]}><Input type="number" min={0} value={cabins[c].bags} onChange={e => setCabin(c, { bags: e.target.value })} /></FormField>
                <FormField id={`${c}-weight`} label="Max weight per bag (kg)" error={errors[`${c}.weight`]}><Input type="number" min={0.1} step="0.1" value={cabins[c].weight} onChange={e => setCabin(c, { weight: e.target.value })} /></FormField>
              </div>
            )}
          </Card>
        ))}
      </section>
      <div><Button type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create flight'}</Button></div>
    </form>
  );
}
