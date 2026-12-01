// Mirrors backend/src/admin/dto/provider-list-response.dto.ts (GET /api/admin/providers, PR #177)
// and provider-status-response.dto.ts (PATCH /api/admin/providers/:type/:id/deactivate|reactivate).

export const PROVIDER_TYPES = ['airline', 'hotel'] as const;
export type ProviderType = (typeof PROVIDER_TYPES)[number];
export const PROVIDER_STATUSES = ['ACTIVE', 'INACTIVE'] as const;
export type ProviderStatus = (typeof PROVIDER_STATUSES)[number];

export interface AdminProvider {
  type: ProviderType;
  /** The airline or hotel ID: also the providerId for moderator creation. */
  providerId: string;
  name: string;
  code?: string;
  city?: string;
  countryCode?: string;
  isActive: boolean;
  createdAt?: string;
}

export interface ProviderStatusResult {
  type: ProviderType;
  providerId: string;
  name: string;
  isActive: boolean;
  /** Moderators and customers with Confirmed bookings who received an inbox notification. */
  notifiedCount: number;
}

export const providerTypeLabels: Record<ProviderType, { one: string; many: string }> = {
  airline: { one: 'airline', many: 'Airlines' },
  hotel: { one: 'hotel', many: 'Hotels' },
};
