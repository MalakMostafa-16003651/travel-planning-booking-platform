'use client';

import { useRouter } from 'next/navigation';
import { useId, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { ErrorAlert } from '@/components/ui/error-alert';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { passwordError, passwordHint } from '@/features/auth/password-rules';
import { ApiError, apiClient } from '@/lib/api/client';
import { ProviderPicker } from './provider-picker';
import type { AdminProvider, ProviderType } from './provider-types';

type ModeratorRole = 'AIRLINE_MODERATOR' | 'HOTEL_MODERATOR';
const roleType: Record<ModeratorRole, ProviderType> = { AIRLINE_MODERATOR: 'airline', HOTEL_MODERATOR: 'hotel' };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface CreatedModerator { userId: string; name: string; email: string; providerName: string; mustChangePassword: boolean }

/**
 * ACC-13: create an airline or hotel moderator (name, email, role) linked to exactly one provider,
 * with an admin-set temporary password that must be changed at first sign-in (POST /api/admin/moderators).
 */
export function ModeratorForm() {
  const router = useRouter();
  const id = useId();
  const busy = useRef(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<ModeratorRole>('AIRLINE_MODERATOR');
  const [provider, setProvider] = useState<AdminProvider | null>(null);
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [created, setCreated] = useState<CreatedModerator | null>(null);

  const clear = (field: string) => setErrors(current => (current[field] ? { ...current, [field]: '' } : current));

  function validate(): Record<string, string> {
    const found: Record<string, string> = {};
    if (!name.trim()) found.name = 'Enter the moderator\'s name.';
    else if (name.trim().length > 120) found.name = 'Use at most 120 characters.';
    if (!EMAIL.test(email.trim())) found.email = 'Enter a valid email address.';
    if (!provider) found.providerId = `Choose the ${roleType[role]} this moderator manages.`;
    const weak = passwordError(password);
    if (weak) found.temporaryPassword = weak;
    return found;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current) return;
    const found = validate();
    setErrors(found);
    setError('');
    if (Object.keys(found).length) return;
    busy.current = true;
    setPending(true);
    try {
      const result = await apiClient<CreatedModerator>('/admin/moderators', {
        method: 'POST',
        body: JSON.stringify({ name: name.trim(), email: email.trim(), role, providerId: provider!.providerId, temporaryPassword: password }),
      });
      setCreated(result);
      setName(''); setEmail(''); setPassword(''); setProvider(null);
      router.refresh();
    } catch (cause) {
      if (cause instanceof ApiError && Object.keys(cause.fields).length) {
        setErrors(Object.fromEntries(Object.entries(cause.fields).map(([field, messages]) => [field, messages[0]])));
        if (!['name', 'email', 'providerId', 'temporaryPassword'].some(field => cause.fields[field])) setError(cause.message);
      } else {
        setError(cause instanceof ApiError ? cause.message : 'Please try again.');
      }
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="grid gap-5 rounded-card border border-border bg-card p-6" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="m-0 text-xl">Create a moderator</h2>
      {created && (
        <p role="status" className="m-0 rounded-control border border-success/25 bg-success/10 p-4 text-sm text-ink">
          {created.name} ({created.email}) can now manage <strong>{created.providerName}</strong>. Give them the temporary password privately; they must change it when they first sign in.
        </p>
      )}
      <fieldset disabled={pending} className="m-0 grid min-w-0 gap-5 border-0 p-0 md:grid-cols-2">
        <FormField id={`${id}-name`} label="Name" error={errors.name}>
          <Input value={name} maxLength={120} autoComplete="off" onChange={event => { setName(event.target.value); setCreated(null); clear('name'); }} />
        </FormField>
        <FormField id={`${id}-email`} label="Email" error={errors.email}>
          <Input type="email" value={email} autoComplete="off" onChange={event => { setEmail(event.target.value); setCreated(null); clear('email'); }} />
        </FormField>
        <fieldset className="m-0 grid gap-2 border-0 p-0 md:col-span-2">
          <legend className="mb-2 text-sm font-semibold text-ink">Role</legend>
          <div className="flex flex-wrap gap-4">
            {(['AIRLINE_MODERATOR', 'HOTEL_MODERATOR'] as const).map(option => (
              <label key={option} className="flex min-h-11 items-center gap-2 text-ink">
                <input type="radio" name={`${id}-role`} checked={role === option} onChange={() => { setRole(option); setProvider(null); setErrors(current => ({ ...current, providerId: '' })); }} />
                {option === 'AIRLINE_MODERATOR' ? 'Airline moderator' : 'Hotel moderator'}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="md:col-span-2">
          <ProviderPicker type={roleType[role]} value={provider} onChange={next => { setProvider(next); setErrors(current => ({ ...current, providerId: '' })); }} error={errors.providerId} disabled={pending} />
        </div>
        <FormField id={`${id}-password`} label="Temporary password" hint={`${passwordHint} Not emailed; give it to them privately.`} error={errors.temporaryPassword}>
          <Input type="text" value={password} maxLength={128} autoComplete="off" spellCheck={false} onChange={event => { setPassword(event.target.value); clear('temporaryPassword'); }} />
        </FormField>
      </fieldset>
      {error && <ErrorAlert message={error} />}
      <div>
        <Button type="submit" disabled={pending}>{pending ? 'Creating…' : 'Create moderator'}</Button>
      </div>
    </form>
  );
}
