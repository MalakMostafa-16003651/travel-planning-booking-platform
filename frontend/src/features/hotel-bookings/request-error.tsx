'use client';

import { ErrorAlert } from '@/components/ui/error-alert';
import { loginHref } from '@/config/routes';
import { isEmailVerificationRequiredError, verificationPath } from '@/features/auth/email-verification';
import { ApiError } from '@/lib/api/client';

/**
 * Says what went wrong and what to do next for a failed hotel booking request. Sign-in and email verification open
 * in a new tab, so the guests the traveler assigned are not lost.
 */
export function RequestError({ error, returnTo }: { error: unknown; returnTo: string }) {
  if (isEmailVerificationRequiredError(error)) {
    return (
      <div className="grid gap-2">
        <ErrorAlert title="Verify your email first" message="Your email must be verified before you can book. Nothing was held." />
        <a href={verificationPath(returnTo)} target="_blank" rel="noreferrer">Verify your email (opens in a new tab)</a>
      </div>
    );
  }
  if (error instanceof ApiError) {
    if (error.status === 401) {
      return (
        <div className="grid gap-2">
          <ErrorAlert title="Your session has ended" message="Sign in again, then come back to this tab and retry. Nothing was held." />
          <a href={loginHref(returnTo)} target="_blank" rel="noreferrer">Sign in (opens in a new tab)</a>
        </div>
      );
    }
    if (error.status === 403) return <ErrorAlert title="You cannot book with this account" message="Only traveler accounts can book hotels." />;
    if (error.status === 429) return <ErrorAlert title="Too many attempts" message="Please wait a minute, then try again. Nothing was held." />;
    if (error.status === 0) return <ErrorAlert title="No connection" message={error.message} />;
    if (error.status >= 500) return <ErrorAlert title="Something went wrong on our side" message="We found no hold for these rooms. Please try again in a moment." />;
    return <ErrorAlert message={error.message} />;
  }
  return <ErrorAlert message="Something went wrong. Please try again." />;
}
