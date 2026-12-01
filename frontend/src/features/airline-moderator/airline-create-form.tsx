'use client';

import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { ErrorAlert } from '@/components/ui/error-alert';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { ApiError, apiClient } from '@/lib/api/client';

/** What the host page (admin providers) receives after a successful create. */
export interface CreatedAirline {
  id: string;
  name: string;
  code: string;
}

interface AirlineApiResponse {
  _id: string;
  name: string;
  code: string;
}

/** API adapter for POST /airlines (admin only, FLT-01). Backend body: { name, code }. */
export async function createAirline(input: { name: string; code: string }): Promise<CreatedAirline> {
  const airline = await apiClient<AirlineApiResponse>('/airlines', { method: 'POST', body: JSON.stringify(input) });
  return { id: airline._id, name: airline.name, code: airline.code };
}

/**
 * Form hosted by the admin providers page. It shows its own API errors (duplicate code, validation),
 * calls onCreated once with { id, name, code }, then clears itself.
 */
export function AirlineCreateForm({ onCreated }: { onCreated?: (airline: CreatedAirline) => void | Promise<void> }) {
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [errors, setErrors] = useState<{ name?: string; code?: string }>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    const found: { name?: string; code?: string } = {};
    if ([...trimmed].length < 2 || [...trimmed].length > 120) found.name = 'Enter a name of 2 to 120 characters.';
    if (!/^[A-Z0-9]{2,8}$/.test(code)) found.code = 'Use 2 to 8 capital letters or digits, for example MS.';
    setErrors(found); setError('');
    if (found.name || found.code) return;
    setBusy(true);
    try {
      const airline = await createAirline({ name: trimmed, code });
      setName(''); setCode(''); setErrors({});
      await onCreated?.(airline);
    } catch (e) {
      if (e instanceof ApiError) {
        setError(e.status === 409 ? 'An airline with this code already exists.' : e.message);
        setErrors({ name: e.fields?.name?.[0], code: e.fields?.code?.[0] });
      } else setError('Could not create the airline. Try again.');
    } finally { setBusy(false); }
  }

  return (
    <form onSubmit={submit} noValidate className="grid gap-4" aria-label="Create airline">
      {error && <ErrorAlert message={error} />}
      <FormField id="ac-name" label="Airline name" error={errors.name}>
        <Input value={name} maxLength={120} onChange={e => setName(e.target.value)} />
      </FormField>
      <FormField id="ac-code" label="Airline code" hint="2 to 8 capital letters or digits." error={errors.code}>
        <Input value={code} maxLength={8} onChange={e => setCode(e.target.value.toUpperCase())} />
      </FormField>
      <div><Button type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create airline'}</Button></div>
    </form>
  );
}
