// Mirrors backend/src/admin-analytics/dto/analytics.dto.ts (BON-01). Amounts are minor units (cents).

export const ANALYTICS_PROVIDER_TYPES = ['airline', 'hotel'] as const;
export type AnalyticsProviderType = (typeof ANALYTICS_PROVIDER_TYPES)[number];

/** The backend accepts at most 366 days, both ends inclusive. */
export const ANALYTICS_MAX_DAYS = 366;

export interface ProviderAnalytics {
  type: AnalyticsProviderType;
  airlineId?: string;
  hotelId?: string;
  name: string;
  bookings: number;
  grossRevenueMinor: number;
  refundedMinor: number;
  netRevenueMinor: number;
  currency: string;
}

export interface AnalyticsPage {
  from: string;
  to: string;
  generatedAt: string;
  basis: string;
  items: ProviderAnalytics[];
  page: number;
  pageSize: number;
  total: number;
}
