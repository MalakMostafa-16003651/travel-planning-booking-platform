'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Pagination, pageCount } from '@/components/data-table';
import { Badge } from '@/components/ui/badge';
import { ErrorAlert } from '@/components/ui/error-alert';
import { Input } from '@/components/ui/input';
import { LoadingState } from '@/components/ui/loading-state';
import { ApiError, apiClient } from '@/lib/api/client';
import { providerTypeLabels, type AdminProvider, type ProviderType } from './provider-types';

interface ProviderPage { items: AdminProvider[]; page: number; pageSize: number; total: number; totalPages: number }

/**
 * ACC-13: choose exactly one airline or hotel for a new moderator, from GET /api/admin/providers
 * (ten per page, searchable). Deactivated providers can be chosen (the backend allows it) and are
 * labelled. The chosen providerId is what POST /api/admin/moderators takes.
 */
export function ProviderPicker({ type, value, onChange, error, disabled }: {
  type: ProviderType;
  value: AdminProvider | null;
  onChange: (provider: AdminProvider | null) => void;
  error?: string;
  disabled?: boolean;
}) {
  const id = useId();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ProviderPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const latest = useRef(0);
  const labels = providerTypeLabels[type];

  // A new type starts a fresh search.
  useEffect(() => { setSearch(''); setPage(1); }, [type]);

  useEffect(() => {
    const request = ++latest.current;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const query = new URLSearchParams({ type });
      if (page > 1) query.set('page', String(page));
      if (search.trim()) query.set('search', search.trim());
      setLoading(true);
      setLoadError('');
      apiClient<ProviderPage>(`/admin/providers?${query}`, { signal: controller.signal })
        .then(result => { if (request === latest.current) setData(result); })
        .catch(cause => {
          if (cause instanceof DOMException && cause.name === 'AbortError') return;
          if (request === latest.current) setLoadError(cause instanceof ApiError ? cause.message : `The ${labels.many.toLowerCase()} could not be loaded.`);
        })
        .finally(() => { if (request === latest.current) setLoading(false); });
    }, search ? 300 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [type, page, search, labels.many]);

  const describedBy = [error ? `${id}-error` : ''].filter(Boolean).join(' ') || undefined;

  return (
    <fieldset className="m-0 grid min-w-0 gap-3 border-0 p-0" aria-describedby={describedBy} disabled={disabled}>
      <legend className="mb-2 text-sm font-semibold text-ink">{type === 'airline' ? 'Airline' : 'Hotel'} this moderator manages</legend>
      {value && (
        <p className="m-0 flex flex-wrap items-center gap-2 text-sm text-ink">
          Selected: <strong>{value.name}</strong>
          {!value.isActive && <Badge tone="neutral">Deactivated</Badge>}
          <button type="button" className="min-h-11 px-2 text-sm font-semibold text-primary hover:underline" onClick={() => onChange(null)}>Change</button>
        </p>
      )}
      {!value && (
        <>
          <div className="grid gap-2">
            <label htmlFor={`${id}-search`} className="text-sm text-muted">Search by name or {type === 'airline' ? 'code' : 'city'}</label>
            <Input id={`${id}-search`} type="search" value={search} maxLength={100} onChange={event => { setSearch(event.target.value); setPage(1); }} />
          </div>
          {loadError && <ErrorAlert message={loadError} />}
          {loading && !data && <LoadingState label={`Loading ${labels.many.toLowerCase()}…`} />}
          {data && data.items.length === 0 && <p className="m-0 text-sm text-muted">No {labels.many.toLowerCase()} match.</p>}
          {data && data.items.length > 0 && (
            <ul className="m-0 grid list-none gap-2 p-0" aria-busy={loading}>
              {data.items.map(provider => (
                <li key={provider.providerId}>
                  <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-control border border-border bg-card px-3 py-2 hover:border-primary">
                    <input type="radio" name={`${id}-provider`} value={provider.providerId} onChange={() => onChange(provider)} />
                    <span className="grid">
                      <span className="font-semibold text-ink">{provider.name}</span>
                      <span className="text-sm text-muted">{provider.type === 'airline' ? provider.code : `${provider.city ?? ''}${provider.countryCode ? `, ${provider.countryCode}` : ''}`}</span>
                    </span>
                    {!provider.isActive && <Badge tone="neutral">Deactivated</Badge>}
                  </label>
                </li>
              ))}
            </ul>
          )}
          {data && <Pagination label={`${labels.many} pages`} page={data.page} totalPages={pageCount(data)} total={data.total} pageSize={data.pageSize} onPageChange={setPage} disabled={loading} />}
        </>
      )}
      {error && <p id={`${id}-error`} className="m-0 text-sm text-danger">{error}</p>}
    </fieldset>
  );
}
