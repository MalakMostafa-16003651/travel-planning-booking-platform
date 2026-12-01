'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { HoldTimer } from '@/components/booking/hold-timer';
import { BookingEmailGate } from '@/features/auth/email-verification';
import { checkoutPath } from '@/features/payments';
import { money } from './format';
import { LinkButton } from './link-button';

/**
 * A live Pending Payment hold (HTL-18). Ismail's HoldTimer counts down from the server's own expiry; when it ends
 * the page re-reads the reservation, because only the server decides that the hold has expired.
 */
export function HoldPanel({ hotelBookingId, expiresAt, serverNow, totalPrice, currency, rebookHref }: {
  hotelBookingId: string;
  expiresAt: string;
  serverNow: string;
  totalPrice: number;
  currency: string;
  rebookHref: string;
}) {
  const router = useRouter();
  const [ended, setEnded] = useState(false);

  return (
    <section aria-label="Payment" className="grid gap-4">
      <HoldTimer
        expiresAt={expiresAt}
        serverNow={serverNow}
        label="Your rooms are held for"
        expiredLabel="Your hold has ended and the rooms were released"
        onExpire={() => { setEnded(true); router.refresh(); }}
      />
      {ended ? (
        <LinkButton href={rebookHref}>Choose rooms again</LinkButton>
      ) : (
        <>
          <BookingEmailGate returnTo={`/bookings/hotels/${hotelBookingId}`}>
            <LinkButton href={checkoutPath('hotel', hotelBookingId)} className="w-full">Continue to payment · {money(totalPrice, currency)}</LinkButton>
          </BookingEmailGate>
          <p className="m-0 text-sm text-muted">You accept the hotel&apos;s policies and pay on the next page. If you do not pay in time, every room is released and nothing is charged.</p>
        </>
      )}
    </section>
  );
}
