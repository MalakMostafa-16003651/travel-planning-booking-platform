import type { Metadata } from 'next';
import Link from 'next/link';
import { DataTable, FilterDate, FilterSelect, Pagination, TableFilters, dateParam, enumParam, pageCount, pageHref, readPage, type DataTableColumn, type SearchParams } from '@/components/data-table';
import { Badge } from '@/components/ui/badge';
import { buttonClassName } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorAlert } from '@/components/ui/error-alert';
import { AdminNav } from '@/features/admin/admin-nav';
import { ANALYTICS_MAX_DAYS, ANALYTICS_PROVIDER_TYPES, type ProviderAnalytics } from '@/features/admin/analytics-types';
import { AdminAccessDenied, AdminLoadFailed } from '@/features/admin/page-states';
import { loadAnalytics, requireAdmin } from '@/features/admin/server';
import { formatMoneyMinorUnits } from '@/lib/format/money';

// Rendering: dynamic SSR. Admin-only financial data, read fresh on every request and never cached.
// The date range, provider type and page live in the URL.
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Analytics', robots: { index: false } };

const PATH = '/admin/analytics';
const DAY_MS = 86_400_000;
const DEFAULT_DAYS = 30;
const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const generated = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });
const typeLabels = { airline: 'Airline', hotel: 'Hotel' } as const;

const isoDay = (time: number) => new Date(time).toISOString().slice(0, 10);
const dayNumber = (value: string) => Date.parse(`${value}T00:00:00Z`) / DAY_MS;

function money(minor: number, currency: string) {
  return <span className="tabular-nums">{formatMoneyMinorUnits(minor, currency)}</span>;
}

const columns: DataTableColumn<ProviderAnalytics>[] = [
  {
    id: 'provider', header: 'Provider', rowHeader: true, cell: row => (
      <div className="grid justify-items-start gap-1">
        <span>{row.name}</span>
        <Badge tone="neutral">{typeLabels[row.type]}</Badge>
      </div>
    ),
  },
  { id: 'bookings', header: 'Paid bookings', align: 'end', cell: row => <span className="tabular-nums">{row.bookings}</span> },
  { id: 'gross', header: 'Gross revenue', align: 'end', cell: row => money(row.grossRevenueMinor, row.currency) },
  { id: 'refunded', header: 'Refunded', align: 'end', cell: row => row.refundedMinor > 0 ? <span className="text-danger">−{money(row.refundedMinor, row.currency)}</span> : money(0, row.currency) },
  { id: 'net', header: 'Net revenue', align: 'end', cell: row => <strong>{money(row.netRevenueMinor, row.currency)}</strong> },
];

export default async function AdminAnalyticsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const returnTo = pageHref(PATH, params, readPage(params));
  if (!(await requireAdmin(returnTo))) return <AdminAccessDenied />;

  // Without dates in the URL the page shows the last 30 days, today included (UTC).
  const today = isoDay(Date.now());
  const to = dateParam(params, 'to') ?? today;
  const from = dateParam(params, 'from') ?? isoDay(Date.parse(`${to}T00:00:00Z`) - (DEFAULT_DAYS - 1) * DAY_MS);
  const type = enumParam(params, 'type', ANALYTICS_PROVIDER_TYPES);
  const page = readPage(params);
  const days = dayNumber(to) - dayNumber(from) + 1;
  const reversedRange = from > to;
  const rangeTooLong = days > ANALYTICS_MAX_DAYS;
  const fromError = reversedRange
    ? 'Choose a start date on or before the end date.'
    : rangeTooLong ? `Choose a later start date for a period of ${ANALYTICS_MAX_DAYS} days or less.` : undefined;
  const toError = reversedRange
    ? 'Choose an end date on or after the start date.'
    : rangeTooLong ? `Choose an earlier end date for a period of ${ANALYTICS_MAX_DAYS} days or less.` : undefined;

  const result = reversedRange || rangeTooLong ? null : await loadAnalytics({ from, to, type, page }, returnTo);
  if (result?.kind === 'forbidden') return <AdminAccessDenied />;
  const current = { ...params, from, to };

  return (
    <div className="page-container page-content stack content-start">
      <div>
        <p className="eyebrow">Administration</p>
        <h1 className="m-0">Analytics</h1>
        <p className="muted mb-0">Paid bookings and revenue per airline and hotel, highest net revenue first. Dates are when the booking was confirmed (UTC).</p>
      </div>
      <AdminNav current={PATH} />

      <TableFilters action={PATH} label="Choose the period" clearHref={PATH}>
        <FilterDate name="from" label="Confirmed from" value={from} max={today} error={fromError} />
        <FilterDate name="to" label="Confirmed to" value={to} max={today} error={toError} />
        <FilterSelect name="type" label="Provider type" value={type} anyLabel="Airlines and hotels" options={ANALYTICS_PROVIDER_TYPES.map(value => ({ value, label: `${typeLabels[value]}s` }))} />
      </TableFilters>

      {result?.kind === 'invalid' && <ErrorAlert title="Check the period" message={result.message} />}
      {result?.kind === 'error' && <AdminLoadFailed message={result.message} retryHref={returnTo} />}
      {result?.kind === 'ok' && (
        result.data.total > 0 && result.data.items.length === 0 ? (
          <EmptyState title="This page is empty" description="There are fewer providers than this page number." action={<Link href={pageHref(PATH, current, 1)} className={buttonClassName('secondary')}>Go to the first page</Link>} />
        ) : (
          <div className="grid gap-4">
            <p className="m-0 text-sm text-muted">
              {day.format(new Date(`${result.data.from}T00:00:00Z`))} to {day.format(new Date(`${result.data.to}T00:00:00Z`))}.
              {' '}Figures as of {generated.format(new Date(result.data.generatedAt))} UTC.
            </p>
            <DataTable
              caption="Revenue per provider"
              columns={columns}
              rows={result.data.items}
              rowKey={row => `${row.type}-${row.airlineId ?? row.hotelId ?? row.name}`}
              empty={<EmptyState title="No paid bookings in this period" description="Only bookings that were paid and confirmed count. Try a longer period or another provider type." />}
            />
            <Pagination label="Provider pages" page={result.data.page} totalPages={pageCount(result.data)} total={result.data.total} pageSize={result.data.pageSize} hrefForPage={next => pageHref(PATH, current, next)} />
            <details className="text-sm text-muted">
              <summary className="cursor-pointer font-semibold text-ink">How these figures are calculated</summary>
              <ul className="mt-2 grid gap-1 pl-5">
                <li>Only paid bookings count. Unpaid holds and failed payments are left out.</li>
                <li>Refunded is what was refunded from those bookings so far, including refunds made after the period.</li>
                <li>A booking with flights from two airlines counts once for each airline, and its amount is split by fare, so airline booking counts do not add up to the number of bookings.</li>
                <li>These are revenue figures, not provider payouts.</li>
              </ul>
            </details>
          </div>
        )
      )}
    </div>
  );
}
