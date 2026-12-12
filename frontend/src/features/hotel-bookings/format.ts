import { formatBookingCents } from '@/features/payments';
import { PLATFORM_CURRENCY } from '@/config/currency';

/** Hotel booking amounts are integer minor units (piastres); Hicham's helper formats them (PAY-04). */
export function money(minor: number, currency = PLATFORM_CURRENCY): string {
  return formatBookingCents(minor, currency);
}

export function count(value: number, singular: string, plural = `${singular}s`): string {
  return `${value} ${value === 1 ? singular : plural}`;
}

/**
 * "Sun, 20 Dec 2026" for a date-only YYYY-MM-DD value. Built with Date.UTC and formatted in UTC, so the calendar
 * day never moves with the browser's or server's time zone.
 */
export function formatStayDate(value: string): string {
  const [year, month, day] = value.split('-').map(Number);
  return new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(Date.UTC(year, month - 1, day)));
}

export function guestLine(adults: number, children: number): string {
  return [count(adults, 'adult'), children ? count(children, 'child', 'children') : ''].filter(Boolean).join(', ');
}

/** "50% refund 7 or more days before check-in", highest first. */
export function tierLines(tiers: { daysBeforeCheckIn: number; refundPercentage: number }[]): string[] {
  return [...tiers]
    .sort((a, b) => b.daysBeforeCheckIn - a.daysBeforeCheckIn)
    .map(tier => `${tier.refundPercentage}% refund ${tier.daysBeforeCheckIn === 0 ? 'until check-in' : `${tier.daysBeforeCheckIn} or more ${tier.daysBeforeCheckIn === 1 ? 'day' : 'days'} before check-in`}`);
}
