'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ApiError, apiClient } from '@/lib/api/client';
import { ActionDialog } from './action-dialog';
import { providerTypeLabels, type AdminProvider, type ProviderStatusResult } from './provider-types';

/**
 * ACC-15: deactivate or reactivate one airline or hotel. This is separate from suspending its
 * moderator's account (that is on Accounts). The backend notifies moderators (and, on
 * deactivation, customers with Confirmed bookings) and records the audit entry.
 */
export function ProviderActions({ provider }: { provider: AdminProvider }) {
  const router = useRouter();
  const [notice, setNotice] = useState('');
  const noun = providerTypeLabels[provider.type].one;
  const action = provider.isActive ? 'deactivate' : 'reactivate';

  async function change() {
    let result: ProviderStatusResult;
    try {
      result = await apiClient<ProviderStatusResult>(`/admin/providers/${provider.type}/${provider.providerId}/${action}`, { method: 'PATCH', body: JSON.stringify({}) });
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) throw new Error(`This ${noun} was already ${provider.isActive ? 'deactivated' : 'reactivated'}, maybe by another admin. Reload to see its current status.`);
      if (cause instanceof ApiError && cause.status === 404) throw new Error(`This ${noun} no longer exists.`);
      throw new Error(cause instanceof ApiError ? cause.message : 'Please try again.');
    }
    const people = result.notifiedCount === 1 ? '1 person was' : `${result.notifiedCount} people were`;
    setNotice(`${result.name} is ${result.isActive ? 'active again' : 'deactivated'}. ${people} notified.`);
    router.refresh();
  }

  return (
    <div className="grid justify-items-start gap-2">
      {provider.isActive ? (
        <ActionDialog
          triggerLabel="Deactivate"
          triggerVariant="danger"
          triggerAriaLabel={`Deactivate ${provider.name}`}
          title={`Deactivate ${provider.name}?`}
          description={<>
            The {noun} is hidden from search and cannot be booked. Existing Confirmed bookings stay valid.
            {provider.type === 'hotel' ? ' Unpaid holds are released.' : ''} Its moderators and customers with Confirmed
            bookings get a notification. This does not suspend the moderator accounts.
          </>}
          submitLabel={`Deactivate ${noun}`}
          submitVariant="danger"
          pendingLabel="Deactivating…"
          onOpen={() => setNotice('')}
          onSubmit={change}
        />
      ) : (
        <ActionDialog
          triggerLabel="Reactivate"
          triggerAriaLabel={`Reactivate ${provider.name}`}
          title={`Reactivate ${provider.name}?`}
          description={<>The {noun} becomes searchable and bookable again. Its moderators get a notification.</>}
          submitLabel={`Reactivate ${noun}`}
          pendingLabel="Reactivating…"
          onOpen={() => setNotice('')}
          onSubmit={change}
        />
      )}
      {notice && <p role="status" className="m-0 max-w-xs whitespace-normal text-sm text-success">{notice}</p>}
    </div>
  );
}
