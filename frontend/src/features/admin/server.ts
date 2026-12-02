import 'server-only';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { loginHref } from '@/config/routes';
import { authCookies, backendUrl } from '@/lib/api/upstream';
import { getServerSession } from '@/lib/api/server-session';
import type { AuthenticatedUser } from '@/types/auth';
import type { AnalyticsPage, AnalyticsProviderType } from './analytics-types';
import type { ReportPage, ReportStatus, TargetType } from './moderation-types';
import type { AdminProvider, ProviderStatus, ProviderType } from './provider-types';
import type { AdminBooking, AuditAction, AuditEntry, AuditTarget, BookingStatus, BookingType, Page } from './records-types';
import type { AccountFilters, AdminAccountPage, Loaded } from './types';

/**
 * Every admin page starts here. No session: sign in and come back. Another role: null, so the page
 * shows "Access denied". The backend's RolesGuard stays the real check on every request.
 */
export async function requireAdmin(returnTo: string): Promise<AuthenticatedUser | null> {
  const user = await getServerSession();
  if (!user) redirect(loginHref(returnTo));
  return user.role === 'ADMIN' ? user : null;
}

async function adminGet<T>(path: string, returnTo: string): Promise<Loaded<T>> {
  const jar = await cookies();
  let response: Response;
  try {
    response = await fetch(new URL(path, backendUrl()), {
      headers: { Cookie: authCookies(jar.toString()) },
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    return { kind: 'error', message: 'Unable to reach the server. Try again in a moment.' };
  }
  if (response.status === 401) redirect(loginHref(returnTo));
  if (response.status === 403) return { kind: 'forbidden' };
  if (response.status === 400) {
    const body = await response.json().catch(() => null) as { message?: string } | null;
    return { kind: 'invalid', message: body?.message || 'Those filters are not valid.' };
  }
  if (response.status === 503) {
    // For example BON-01 refuses a partial report when financial records disagree; show its reason.
    const body = await response.json().catch(() => null) as { message?: string } | null;
    return { kind: 'error', message: body?.message || 'The service is unavailable. Try again in a moment.' };
  }
  if (!response.ok) return { kind: 'error', message: 'The list could not be loaded. Try again in a moment.' };
  return { kind: 'ok', data: await response.json() as T };
}

/** ACC-14: GET /api/admin/accounts, newest first, 10 per page, with search/role/status filters. */
export function loadAccounts(filters: AccountFilters, returnTo: string): Promise<Loaded<AdminAccountPage>> {
  const query = new URLSearchParams();
  if (filters.page > 1) query.set('page', String(filters.page));
  if (filters.search) query.set('search', filters.search);
  if (filters.role) query.set('role', filters.role);
  if (filters.status) query.set('status', filters.status);
  return adminGet<AdminAccountPage>(`/api/admin/accounts${query.size ? `?${query}` : ''}`, returnTo);
}

/** GEN-10: GET /api/admin/reports, OPEN by default, newest first, 10 per page. */
export function loadReports(filters: { page: number; status?: ReportStatus; targetType?: TargetType }, returnTo: string): Promise<Loaded<ReportPage>> {
  const query = new URLSearchParams();
  if (filters.page > 1) query.set('page', String(filters.page));
  if (filters.status) query.set('status', filters.status);
  if (filters.targetType) query.set('targetType', filters.targetType);
  return adminGet<ReportPage>(`/api/admin/reports${query.size ? `?${query}` : ''}`, returnTo);
}

/** Date-only filters cover the whole day: from = 00:00:00Z, to = 23:59:59.999Z (UTC). */
function setRange(query: URLSearchParams, from?: string, to?: string) {
  if (from) query.set('from', `${from}T00:00:00.000Z`);
  if (to) query.set('to', `${to}T23:59:59.999Z`);
}

/** ACC-17: GET /api/admin/bookings, flights and hotels together unless a type is chosen. Read-only. */
export function loadBookings(filters: { page: number; type?: BookingType; status?: BookingStatus; from?: string; to?: string }, returnTo: string): Promise<Loaded<Page<AdminBooking>>> {
  const query = new URLSearchParams();
  if (filters.page > 1) query.set('page', String(filters.page));
  if (filters.type) query.set('type', filters.type);
  if (filters.status) query.set('status', filters.status);
  setRange(query, filters.from, filters.to);
  return adminGet<Page<AdminBooking>>(`/api/admin/bookings${query.size ? `?${query}` : ''}`, returnTo);
}

/** GEN-07: GET /api/admin/audit-logs, newest first, append-only records from the backend. */
export function loadAuditLogs(filters: { page: number; action?: AuditAction; targetType?: AuditTarget; from?: string; to?: string }, returnTo: string): Promise<Loaded<Page<AuditEntry>>> {
  const query = new URLSearchParams();
  if (filters.page > 1) query.set('page', String(filters.page));
  if (filters.action) query.set('action', filters.action);
  if (filters.targetType) query.set('targetType', filters.targetType);
  setRange(query, filters.from, filters.to);
  return adminGet<Page<AuditEntry>>(`/api/admin/audit-logs${query.size ? `?${query}` : ''}`, returnTo);
}

/** ACC-13/ACC-15: GET /api/admin/providers (PR #177), active and deactivated, newest first, 10 per page. */
export function loadProviders(filters: { type: ProviderType; page: number; search?: string; status?: ProviderStatus }, returnTo: string): Promise<Loaded<Page<AdminProvider>>> {
  const query = new URLSearchParams({ type: filters.type });
  if (filters.page > 1) query.set('page', String(filters.page));
  if (filters.search) query.set('search', filters.search);
  if (filters.status) query.set('status', filters.status);
  return adminGet<Page<AdminProvider>>(`/api/admin/providers?${query}`, returnTo);
}

/** BON-01: GET /api/admin/analytics, bookings and revenue per provider for a confirmation-date range, 10 per page. */
export function loadAnalytics(filters: { from: string; to: string; type?: AnalyticsProviderType; page: number }, returnTo: string): Promise<Loaded<AnalyticsPage>> {
  const query = new URLSearchParams({ from: filters.from, to: filters.to, page: String(filters.page) });
  if (filters.type) query.set('type', filters.type);
  return adminGet<AnalyticsPage>(`/api/admin/analytics?${query}`, returnTo);
}
