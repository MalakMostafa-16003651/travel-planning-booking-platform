import type { Metadata } from 'next';
import Link from 'next/link';
import { DataTable, FilterSearch, FilterSelect, Pagination, TableFilters, enumParam, firstParam, pageCount, pageHref, readPage, type DataTableColumn, type SearchParams } from '@/components/data-table';
import { Badge } from '@/components/ui/badge';
import { buttonClassName } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorAlert } from '@/components/ui/error-alert';
import { AdminNav } from '@/features/admin/admin-nav';
import { ProviderCreatePanel } from '@/features/admin/provider-create-panel';
import { AdminAccessDenied, AdminLoadFailed } from '@/features/admin/page-states';
import { ProviderActions } from '@/features/admin/provider-actions';
import { PROVIDER_STATUSES, PROVIDER_TYPES, providerTypeLabels, type AdminProvider, type ProviderType } from '@/features/admin/provider-types';
import { loadProviders, requireAdmin } from '@/features/admin/server';

// Rendering: dynamic SSR. Admin-only data, read fresh on every request and never cached.
// Type, search, status and page live in the URL.
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Providers', robots: { index: false } };

const PATH = '/admin/providers';
const added = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

function columnsFor(type: ProviderType): DataTableColumn<AdminProvider>[] {
  return [
    { id: 'name', header: 'Name', rowHeader: true, cell: provider => provider.name },
    type === 'airline'
      ? { id: 'code', header: 'Code', cell: provider => <code>{provider.code}</code> }
      : { id: 'city', header: 'City', cell: provider => `${provider.city ?? ''}${provider.countryCode ? `, ${provider.countryCode}` : ''}` },
    { id: 'status', header: 'Status', cell: provider => <Badge tone={provider.isActive ? 'success' : 'neutral'}>{provider.isActive ? 'Active' : 'Deactivated'}</Badge> },
    { id: 'added', header: 'Added', cell: provider => provider.createdAt ? added.format(new Date(provider.createdAt)) : '—' },
    { id: 'actions', header: 'Actions', cell: provider => <ProviderActions provider={provider} /> },
  ];
}

export default async function AdminProvidersPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const type = enumParam(params, 'type', PROVIDER_TYPES) ?? 'airline';
  const returnTo = pageHref(PATH, { ...params, type }, readPage(params));
  if (!(await requireAdmin(returnTo))) return <AdminAccessDenied />;

  const filters = {
    type,
    page: readPage(params),
    search: firstParam(params, 'search')?.slice(0, 100),
    status: enumParam(params, 'status', PROVIDER_STATUSES),
  };
  const filtered = Boolean(filters.search || filters.status);
  const result = await loadProviders(filters, returnTo);
  if (result.kind === 'forbidden') return <AdminAccessDenied />;
  const labels = providerTypeLabels[type];
  const typeHref = (next: ProviderType) => `${PATH}?type=${next}`;

  return (
    <div className="page-container page-content stack content-start">
      <div>
        <p className="eyebrow">Administration</p>
        <h1 className="m-0">Providers</h1>
        <p className="muted mb-0">Every airline and hotel, newest first, including deactivated ones. Deactivating hides a provider from search and booking; existing Confirmed bookings stay valid. Suspending a moderator is a separate action on Accounts.</p>
      </div>
      <AdminNav current={PATH} />

      <nav aria-label="Provider type" className="flex gap-2">
        {PROVIDER_TYPES.map(option => (
          <Link
            key={option}
            href={typeHref(option)}
            aria-current={option === type ? 'page' : undefined}
            className={`rounded-control border px-3 py-2 text-sm font-semibold no-underline ${option === type ? 'border-primary bg-primary text-white' : 'border-border text-ink hover:border-primary'}`}
          >
            {providerTypeLabels[option].many}
          </Link>
        ))}
      </nav>

      <TableFilters action={PATH} label={`Filter ${labels.many.toLowerCase()}`} clearHref={typeHref(type)}>
        <input type="hidden" name="type" value={type} />
        <FilterSearch label={type === 'airline' ? 'Name or code' : 'Name or city'} value={filters.search} placeholder={type === 'airline' ? 'For example Nile or NA' : 'For example Cataract or Aswan'} />
        <FilterSelect name="status" label="Status" value={filters.status} anyLabel="Active and deactivated" options={[{ value: 'ACTIVE', label: 'Active' }, { value: 'INACTIVE', label: 'Deactivated' }]} />
      </TableFilters>

      {/* Create forms are supplied by their owners (registry): Gamila's AirlineCreateForm (#193) and
          Lama's HotelCreateForm (#164). Keyed by type so switching tabs closes an open form. */}
      <ProviderCreatePanel key={type} type={type} />

      {result.kind === 'invalid' && <ErrorAlert title="Check the filters" message={result.message} />}
      {result.kind === 'error' && <AdminLoadFailed message={result.message} retryHref={returnTo} />}
      {result.kind === 'ok' && (
        result.data.total > 0 && result.data.items.length === 0 ? (
          <EmptyState title="This page is empty" description={`There are fewer ${labels.many.toLowerCase()} than this page number.`} action={<Link href={pageHref(PATH, { ...params, type }, 1)} className={buttonClassName('secondary')}>Go to the first page</Link>} />
        ) : (
          <div className="grid gap-4">
            <DataTable
              caption={labels.many}
              columns={columnsFor(type)}
              rows={result.data.items}
              rowKey={provider => provider.providerId}
              empty={<EmptyState
                title={filtered ? `No ${labels.many.toLowerCase()} match these filters` : `No ${labels.many.toLowerCase()} yet`}
                action={filtered ? <Link href={typeHref(type)} className={buttonClassName('secondary')}>Clear filters</Link> : undefined}
              />}
            />
            <Pagination label={`${labels.many} pages`} page={result.data.page} totalPages={pageCount(result.data)} total={result.data.total} pageSize={result.data.pageSize} hrefForPage={page => pageHref(PATH, { ...params, type }, page)} />
          </div>
        )
      )}
    </div>
  );
}
