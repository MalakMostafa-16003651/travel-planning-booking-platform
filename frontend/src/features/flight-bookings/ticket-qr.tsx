'use client';

import { QRCodeSVG } from 'qrcode.react';

/**
 * A boarding code for one flight: the booking reference, flight number and departure date as text,
 * so a phone camera reads it back. It is not an airline barcode (IATA BCBP); check-in still uses the reference.
 */
export function TicketQr({ reference, flightNumber, departureAt }: { reference: string; flightNumber: string; departureAt: string }) {
  const value = `${reference} ${flightNumber} ${departureAt.slice(0, 10)}`;
  return (
    <div className="inline-grid gap-2">
      <div className="rounded-xl bg-white p-2 leading-none">
        <QRCodeSVG value={value} size={104} level="M" title={`Boarding code for ${flightNumber}, booking ${reference}`} />
      </div>
    </div>
  );
}
