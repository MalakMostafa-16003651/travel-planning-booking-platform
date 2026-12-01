import type { Metadata } from 'next';
import Link from 'next/link';
import { DataTable, FilterSearch, FilterSelect, Pagination, TableFilters, enumParam, firstParam, pageCount, pageHref, readPage, type DataTableColumn, type SearchParams } from '@/components/data-table';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { buttonClassName } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorAlert } from '@/components/ui/error-alert';
import { AccountActions } from '@/features/admin/account-actions';
import { AdminNav } from '@/features/admin/admin-nav';
import { ModeratorForm } from '@/features/admin/moderator-form';
import { AdminAccessDenied, AdminLoadFailed } from '@/features/admin/page-states';
import { loadAccounts, requireAdmin } from '@/features/admin/server';
import { ACCOUNT_STATUSES, type AdminAccount } from '@/features/admin/types';
import type { AccountStatus } from '@/types/auth';

// Rendering: dynamic SSR shell with a client create form. Admin-only, read fresh, never cached.
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Moderators', robots: { index: false } };

const PATH = '/admin/moderators';
const ROLES = ['AIRLINE_MODERATOR', 'HOTEL_MODERATOR'] as const;
const roleLabels = { AIRLINE_MODERATOR: 'Airline moderators', HOTEL_MODERATOR: 'Hotel moderators' } as const;
const statusLabels: Record<AccountStatus, string> = { ACTIVE: 'Active', SUSPENDED: 'Suspended', DEACTIVATED: 'Deactivated' };
const statusTones: Record<AccountStatus, BadgeTone> = { ACTIVE: 'success', SUSPENDED: 'warning', DEACTIVATED: 'neutral' };
const registered = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

const columns: DataTableColumn<AdminAccount>[] = [
  { id: 'name', header: 'Name', rowHeader: true, cell: account => account.name },
  { id: 'email', header: 'Email', cell: account => account.email },
  { id: 'status', header: 'Status', cell: account => <Badge tone={statusTones[account.status]}>{statusLabels[account.status] ?? account.status}</Badge> },
  { id: 'created', header: 'Created', cell: account => registered.format(new Date(account.createdAt)) },
  { id: 'actions', header: 'Actions', cell: account => <AccountActions account={account} /> },
];

export default async function AdminModeratorsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const role = enumParam(params, 'role', ROLES) ?? 'AIRLINE_MODERATOR';
  const returnTo = pageHref(PATH, { ...params, role }, readPage(params));
  if (!(await requireAdmin(returnTo))) return <AdminAccessDenied />;

  const filters = {
    page: readPage(params),
    role,
    search: firstParam(params, 'search')?.slice(0, 100),
    status: enumParam(params, 'status', ACCOUNT_STATUSES),
  };
  const filtered = Boolean(filters.search || filters.status);
  const result = await loadAccounts(filters, returnTo);
  if (result.kind === 'forbidden') return <AdminAccessDenied />;
  const roleHref = (next: (typeof ROLES)[number]) => `${PATH}?role=${next}`;

  return (
    <div className="page-container page-content stack content-start">
      <div>
        <p className="eyebrow">Administration</p>
        <h1 className="m-0">Moderators</h1>
        <p className="muted mb-0">Create airline and hotel moderators, each linked to exactly one airline or hotel. They sign in with a temporary password and must change it first. Suspending a moderator does not deactivate their provider.</p>
      </div>
      <AdminNav current={PATH} />

      <ModeratorForm />

      <section aria-labelledby="moderator-list-heading" className="grid gap-4">
        <h2 id="moderator-list-heading" className="m-0 text-xl">Existing moderators</h2>
        <nav aria-label="Moderator type" className="flex gap-2">
          {ROLES.map(option => (
            <Link
              key={option}
              href={roleHref(option)}
              aria-current={option === role ? 'page' : undefined}
              className={`rounded-control border px-3 py-2 text-sm font-semibold no-underline ${option === role ? 'border-primary bg-primary text-white' : 'border-border text-ink hover:border-primary'}`}
            >
              {roleLabels[option]}
            </Link>
          ))}
        </nav>
        <TableFilters action={PATH} label="Filter moderators" clearHref={roleHref(role)}>
          <input type="hidden" name="role" value={role} />
          <FilterSearch label="Name or email" value={filters.search} />
          <FilterSelect name="status" label="Status" value={filters.status} anyLabel="All statuses" options={ACCOUNT_STATUSES.map(status => ({ value: status, label: statusLabels[status] }))} />
        </TableFilters>

        {result.kind === 'invalid' && <ErrorAlert title="Check the filters" message={result.message} />}
        {result.kind === 'error' && <AdminLoadFailed message={result.message} retryHref={returnTo} />}
        {result.kind === 'ok' && (
          result.data.total > 0 && result.data.items.length === 0 ? (
            <EmptyState title="This page is empty" description="There are fewer moderators than this page number." action={<Link href={pageHref(PATH, { ...params, role }, 1)} className={buttonClassName('secondary')}>Go to the first page</Link>} />
          ) : (
            <div className="grid gap-4">
              <DataTable
                caption={roleLabels[role]}
                columns={columns}
                rows={result.data.items}
                rowKey={account => account.userId}
                empty={<EmptyState
                  title={filtered ? 'No moderators match these filters' : `No ${roleLabels[role].toLowerCase()} yet`}
                  description={filtered ? undefined : 'Create one with the form above.'}
                  action={filtered ? <Link href={roleHref(role)} className={buttonClassName('secondary')}>Clear filters</Link> : undefined}
                />}
              />
              <Pagination label="Moderator pages" page={result.data.page} totalPages={pageCount(result.data)} total={result.data.total} pageSize={result.data.pageSize} hrefForPage={page => pageHref(PATH, { ...params, role }, page)} />
            </div>
          )
        )}
      </section>
    </div>
  );
}
