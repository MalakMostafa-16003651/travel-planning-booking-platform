'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { NestedListPagination, useNestedListPage } from '@/components/data-table/nested-list-pagination';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ErrorAlert } from '@/components/ui/error-alert';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { LoadingState } from '@/components/ui/loading-state';
import { PLATFORM_CURRENCY } from '@/config/currency';
import { useSession } from '@/features/auth/session-provider';
import { apiClient } from '@/lib/api/client';
import { formatPrice } from '@/lib/flights/format';
import type { Airline } from './types';

interface Tier { days: string; percent: string }

/** FLT-08 (extra-baggage policy) and FLT-09 (cancellation refund tiers). */
export function PoliciesForm() {
  const { user } = useSession();
  // The account this form was loaded for. A save sends it, so a form left open in a tab whose account
  // has since changed is refused instead of saving to the other account's airline.
  const [loadedFor] = useState(user?.userId);
  const [airline, setAirline] = useState<Airline | null>(null);
  const [price, setPrice] = useState('');
  const [maxBags, setMaxBags] = useState('');
  const [tiers, setTiers] = useState<Tier[]>([]);
  const { visible, pagination, showAppendedItem } = useNestedListPage(tiers);
  const firstTierIndex = (pagination.page - 1) * pagination.pageSize;
  const [error, setError] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    apiClient<Airline>('/airlines/me').then(a => {
      setAirline(a);
      setPrice(String(a.baggagePolicy.pricePerExtraBag / 100));
      setMaxBags(String(a.baggagePolicy.maxExtraBagsPerPassenger));
      setTiers([...a.cancellationTiers].sort((x, y) => y.daysBeforeDeparture - x.daysBeforeDeparture).map(t => ({ days: String(t.daysBeforeDeparture), percent: String(t.refundPercentage) })));
    }).catch(e => setError(e instanceof Error ? e.message : 'Could not load policies.'));
  }, []);

  function validate() {
    const e: Record<string, string> = {};
    if (!(Number(price) > 0)) e.price = 'Price per extra bag must be above 0.';
    else if (!/^\d+(\.\d{1,2})?$/.test(price.trim()) || Math.round(Number(price) * 100) < 1) e.price = 'Use at most 2 decimals, for example 12.50.';
    // A blank field is 0 in Number(), so check it is not blank: clearing it must not silently set 0 extra bags.
    if (maxBags.trim() === '' || !(Number.isInteger(Number(maxBags)) && Number(maxBags) >= 0)) e.maxBags = 'Whole number, 0 or more.';
    const seen = new Set<string>();
    tiers.forEach((t, i) => {
      if (!(Number.isInteger(Number(t.days)) && Number(t.days) >= 0 && t.days.trim() !== '')) e[`d${i}`] = 'Whole days, 0 or more.';
      else if (seen.has(String(Number(t.days)))) e[`d${i}`] = 'Each day threshold must be unique.';
      seen.add(String(Number(t.days)));
      if (!(t.percent.trim() !== '' && Number(t.percent) >= 0 && Number(t.percent) <= 100)) e[`p${i}`] = '0 to 100.';
    });
    return e;
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setNotice(''); setError('');
    const found = validate();
    setErrors(found);
    if (Object.keys(found).length || !airline) {
      const firstInvalidTier = tiers.findIndex((_, index) => found[`d${index}`] || found[`p${index}`]);
      if (firstInvalidTier >= 0) pagination.onPageChange(Math.floor(firstInvalidTier / pagination.pageSize) + 1);
      return;
    }
    setBusy(true);
    try {
      const updated = await apiClient<Airline>('/airlines/me/policies', {
        method: 'PATCH',
        headers: loadedFor ? { 'X-Expected-User-Id': loadedFor } : undefined,
        body: JSON.stringify({
          baggagePolicy: { pricePerExtraBag: Math.round(Number(price) * 100), maxExtraBagsPerPassenger: Number(maxBags) },
          cancellationTiers: tiers.map(t => ({ daysBeforeDeparture: Number(t.days), refundPercentage: Number(t.percent) })),
        }),
      });
      setAirline(updated); setNotice('Policies saved.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(false); }
  }

  if (!airline && !error) return <LoadingState label="Loading policies…" />;
  if (!airline) return <ErrorAlert message={error} />;
  return (
    <form onSubmit={save} noValidate className="stack md:max-w-2xl">
      <h1 className="m-0">Airline policies</h1>
      {error && <ErrorAlert message={error} />}
      {notice && <p role="status" className="m-0 text-sm">{notice}</p>}
      <Card className="grid gap-4 sm:grid-cols-2">
        <h2 className="m-0 text-base sm:col-span-2">Extra baggage</h2>
        <FormField id="pol-price" label={`Price per extra bag (${PLATFORM_CURRENCY})`} error={errors.price} hint={`Currently ${formatPrice(airline.baggagePolicy.pricePerExtraBag)}`}><Input type="number" min={0} step="0.01" value={price} onChange={e => setPrice(e.target.value)} /></FormField>
        <FormField id="pol-max" label="Max extra bags per passenger" error={errors.maxBags}><Input type="number" min={0} value={maxBags} onChange={e => setMaxBags(e.target.value)} /></FormField>
      </Card>
      <Card className="grid gap-4">
        <h2 className="m-0 text-base">Cancellation refunds</h2>
        <p className="m-0 text-sm text-muted">A cancellation uses the tier with the highest day threshold that does not exceed the days left before departure. Otherwise the refund is 0%.</p>
        {tiers.length === 0 && <p className="m-0 text-sm text-muted">No tiers: cancellations are not refunded.</p>}
        {visible.map((t, pageIndex) => {
          const i = firstTierIndex + pageIndex;
          return (
          <div key={i} className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]">
            <FormField id={`tier-d-${i}`} label="Days before departure (at least)" error={errors[`d${i}`]}><Input type="number" min={0} value={t.days} onChange={e => setTiers(ts => ts.map((x, j) => j === i ? { ...x, days: e.target.value } : x))} /></FormField>
            <FormField id={`tier-p-${i}`} label="Refund %" error={errors[`p${i}`]}><Input type="number" min={0} max={100} step="any" value={t.percent} onChange={e => setTiers(ts => ts.map((x, j) => j === i ? { ...x, percent: e.target.value } : x))} /></FormField>
            <Button type="button" variant="secondary" aria-label={`Remove tier ${i + 1}`} onClick={() => {
              setTiers(ts => ts.filter((_, j) => j !== i));
              setErrors({});
            }}>Remove</Button>
          </div>
          );
        })}
        <NestedListPagination {...pagination} label="Cancellation tier pages" />
        <div><Button type="button" variant="secondary" onClick={() => {
          setTiers(ts => [...ts, { days: '', percent: '' }]);
          showAppendedItem();
        }}>Add tier</Button></div>
      </Card>
      <div><Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save policies'}</Button></div>
    </form>
  );
}
