'use client';

import { Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { AirlineCreateForm } from '@/features/airline-moderator/airline-create-form';
import { HotelCreateForm } from '@/features/hotels/hotel-create-form';
import type { ProviderType } from './provider-types';

/**
 * ACC-15: the "Add an airline" / "Add a hotel" entry point on /admin/providers. The forms, their
 * validation and their API errors belong to their owners: Gamila's AirlineCreateForm (#193) and
 * Lama's HotelCreateForm (#164). This page only opens the right form and, after a create, shows the
 * unfiltered list of that type again so the new provider appears first (newest first).
 */
export function ProviderCreatePanel({ type }: { type: ProviderType }) {
  const router = useRouter();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const noun = type === 'airline' ? 'an airline' : 'a hotel';

  function created(label: string) {
    setNotice(`${label} was added.`);
    setOpen(false);
    router.push(`/admin/providers?type=${type}`);
    router.refresh();
  }

  return (
    <section aria-labelledby={`${id}-title`} className="grid gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <h2 id={`${id}-title`} className="sr-only">Add {noun}</h2>
        <Button variant={open ? 'secondary' : 'primary'} aria-expanded={open} aria-controls={`${id}-form`} onClick={() => { setOpen(value => !value); setNotice(''); }}>
          {open ? 'Close' : <><Plus size={16} aria-hidden="true" />Add {noun}</>}
        </Button>
        {notice && <p role="status" className="m-0 text-sm text-success">{notice}</p>}
      </div>
      {open && (
        <div id={`${id}-form`} className="rounded-card border border-border bg-card p-6">
          {type === 'airline'
            ? <AirlineCreateForm onCreated={airline => created(`${airline.name} (${airline.code})`)} />
            : <HotelCreateForm onCreated={hotel => created(`${hotel.name} in ${hotel.city}`)} />}
        </div>
      )}
    </section>
  );
}
