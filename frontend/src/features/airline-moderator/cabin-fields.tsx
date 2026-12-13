import type { Dispatch, SetStateAction } from 'react';
import { Card } from '@/components/ui/card';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { PLATFORM_CURRENCY } from '@/config/currency';
import { cabinLabel } from '@/lib/flights/format';
import { CABIN_CLASSES, type CabinClass } from '@/lib/flights/types';

interface CabinDraft { enabled: boolean; totalSeats: string; price: string; bags: string; weight: string }
const emptyCabin = (): CabinDraft => ({ enabled: false, totalSeats: '', price: '', bags: '1', weight: '23' });

type CabinDrafts = Record<CabinClass, CabinDraft>;

export function createCabinDrafts(): CabinDrafts {
  return {
    ECONOMY: { ...emptyCabin(), enabled: true },
    PREMIUM_ECONOMY: emptyCabin(),
    BUSINESS: emptyCabin(),
    FIRST: emptyCabin(),
  };
}

export function validateCabins(cabins: CabinDrafts) {
  const e: Record<string, string> = {};
  const chosen = CABIN_CLASSES.filter(c => cabins[c].enabled);
  if (chosen.length === 0) e.cabins = 'Add at least one cabin.';
  for (const c of chosen) {
    const d = cabins[c];
    if (!(Number.isInteger(Number(d.totalSeats)) && Number(d.totalSeats) >= 1)) e[`${c}.seats`] = 'Whole number, at least 1.';
    if (!(Number(d.price) > 0)) e[`${c}.price`] = 'Price must be above 0.';
    else if (!/^\d+(\.\d{1,2})?$/.test(d.price.trim())) e[`${c}.price`] = 'Use at most 2 decimal places.';
    if (!(Number.isInteger(Number(d.bags)) && Number(d.bags) >= 0)) e[`${c}.bags`] = 'Whole number, 0 or more.';
    if (!(Number(d.weight) >= 0.1)) e[`${c}.weight`] = 'At least 0.1 kg.';
  }
  return e;
}

export function buildCabinPayload(cabins: CabinDrafts) {
  return {
    cabins: CABIN_CLASSES.filter(c => cabins[c].enabled).map(c => ({
      cabinClass: c, totalSeats: Number(cabins[c].totalSeats), price: Math.round(Number(cabins[c].price) * 100),
      baggageAllowanceCount: Number(cabins[c].bags), baggageMaxWeightKg: Number(cabins[c].weight),
    })),
  };
}

export function CabinFields({ cabins, errors, onChange }: {
  cabins: CabinDrafts;
  errors: Record<string, string>;
  onChange: Dispatch<SetStateAction<CabinDrafts>>;
}) {
  function setCabin(cabin: CabinClass, patch: Partial<CabinDraft>) {
    onChange(prev => ({ ...prev, [cabin]: { ...prev[cabin], ...patch } }));
  }

  return (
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
              <FormField id={`${c}-price`} label={`Price per passenger (${PLATFORM_CURRENCY})`} error={errors[`${c}.price`]}><Input type="number" min={0} step="0.01" value={cabins[c].price} onChange={e => setCabin(c, { price: e.target.value })} /></FormField>
              <FormField id={`${c}-bags`} label="Free bags" error={errors[`${c}.bags`]}><Input type="number" min={0} value={cabins[c].bags} onChange={e => setCabin(c, { bags: e.target.value })} /></FormField>
              <FormField id={`${c}-weight`} label="Max weight per bag (kg)" error={errors[`${c}.weight`]}><Input type="number" min={0.1} step="0.1" value={cabins[c].weight} onChange={e => setCabin(c, { weight: e.target.value })} /></FormField>
            </div>
          )}
        </Card>
      ))}
    </section>
  );
}
