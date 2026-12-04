'use client';

import { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorAlert } from '@/components/ui/error-alert';
import { FormField } from '@/components/ui/form-field';
import { LoadingState } from '@/components/ui/loading-state';
import { Select } from '@/components/ui/select';
import { apiClient } from '@/lib/api/client';
import { cabinLabel } from '@/lib/flights/format';
import type { CabinClass, Flight, Page } from '@/lib/flights/types';

interface BookingRow {
  flightBookingId: string;
  bookingReference?: string;
  passengerNames: string[];
  cabinClass?: CabinClass;
  seatCount: number;
  status: string;
}

/** FLT-29: read-only passenger/booking list per flight, plus CSV export. */
export function PassengerList({ initialFlightId }: { initialFlightId?: string }) {
  const [flights, setFlights] = useState<Flight[]>([]);
  const [flightId, setFlightId] = useState(initialFlightId ?? '');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Page<BookingRow> | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    apiClient<Page<Flight>>('/flights/mine?page=1').then(p => setFlights(p.items)).catch(e => setError(e instanceof Error ? e.message : 'Could not load flights.'));
  }, []);

  useEffect(() => {
    if (!flightId) { setData(null); return; }
    let alive = true;
    setLoading(true); setError('');
    apiClient<Page<BookingRow>>(`/flights/${flightId}/bookings?page=${page}`)
      .then(d => { if (alive) setData(d); })
      .catch(e => { if (alive) setError(e instanceof Error ? e.message : 'Could not load passengers.'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [flightId, page]);

  async function exportCsv() {
    setExporting(true); setError('');
    try {
      const response = await fetch(`/api/flights/${encodeURIComponent(flightId)}/bookings/export.csv`, { credentials: 'include', cache: 'no-store' });
      if (!response.ok) throw new Error('The export could not be created. Try again.');
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url; link.download = `passengers-${flightId}.csv`;
      document.body.append(link); link.click(); link.remove();
      URL.revokeObjectURL(url);
    } catch (e) { setError(e instanceof Error ? e.message : 'Export failed.'); } finally { setExporting(false); }
  }

  // The moderator list has no totalPages, so derive it from total and pageSize.
  const totalPages = data ? Math.max(1, Math.ceil(data.total / (data.pageSize || 10))) : 1;
  return (
    <div className="stack">
      <h1 className="m-0">Passengers</h1>
      <div className="max-w-md">
        <FormField id="pf" label="Flight">
          <Select value={flightId} onChange={e => { setFlightId(e.target.value); setPage(1); }}>
            <option value="">Select a flight</option>
            {flightId && !flights.some(f => f.flightId === flightId) && <option value={flightId}>Selected flight</option>}
            {flights.map(f => <option key={f.flightId} value={f.flightId}>{f.flightNumber} · {f.departureAirport.code} → {f.arrivalAirport.code} · {f.departureLocalDateTime.slice(0, 10)}</option>)}
          </Select>
        </FormField>
      </div>
      {error && <ErrorAlert message={error} />}
      {loading && <LoadingState label="Loading passengers…" />}
      {!flightId && <EmptyState title="Choose a flight" description="Pick one of your flights to see its bookings." />}
      {data && !loading && data.items.length === 0 && <EmptyState title="No bookings yet" />}
      {data && data.items.length > 0 && (
        <>
          <div><Button variant="secondary" onClick={() => void exportCsv()} disabled={exporting}>{exporting ? 'Preparing…' : 'Download CSV'}</Button></div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[32rem] border-collapse text-left text-sm">
              <thead><tr className="border-b border-border"><th className="py-2 pr-3">Reference</th><th className="py-2 pr-3">Passengers</th><th className="py-2 pr-3">Cabin</th><th className="py-2 pr-3">Seats</th><th className="py-2">Status</th></tr></thead>
              <tbody>
                {data.items.map(b => (
                  <tr key={b.flightBookingId} className="border-b border-border align-top">
                    <td className="py-2 pr-3">{b.bookingReference ?? '—'}</td>
                    <td className="py-2 pr-3">{b.passengerNames.join(', ')}</td>
                    <td className="py-2 pr-3">{b.cabinClass ? cabinLabel(b.cabinClass) : '—'}</td>
                    <td className="py-2 pr-3">{b.seatCount}</td>
                    <td className="py-2"><Badge>{b.status}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {totalPages > 1 && (
            <nav aria-label="Pagination" className="flex items-center justify-between gap-3">
              <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Previous</Button>
              <span className="text-sm text-muted">Page {page} of {totalPages}</span>
              <Button variant="secondary" disabled={page >= totalPages} onClick={() => setPage(p => p + 1)}>Next</Button>
            </nav>
          )}
        </>
      )}
    </div>
  );
}
