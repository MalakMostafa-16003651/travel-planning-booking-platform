import { expect, request as playwrightRequest, type Page } from '@playwright/test';

// Real Chrome, real Next proxy, real Nest app and transactions, on a disposable database (scripts/hotel-bookings-backend.cjs).

export type Account = { email: string; password: string };
export type Room = { roomId: string; name: string; capacity: number; pricePerNight: number };
export type Hotel = { hotelId: string; hotelName: string; rooms: Room[]; checkIn: string; checkOut: string };

export async function fixture<T = Record<string, never>>(control: string, query: Record<string, string | number> = {}): Promise<T> {
  const context = await playwrightRequest.newContext();
  const params = new URLSearchParams(Object.entries(query).map(([key, value]) => [key, String(value)]));
  const response = await context.post(`http://127.0.0.1:3160/__m2-hotel-bookings-fixture/${control}?${params}`, { headers: { 'X-M2-Hotel-Bookings-Fixture': 'hotel-bookings' } });
  const body = await response.json();
  expect(response.status(), JSON.stringify(body)).toBe(200);
  await context.dispose();
  return body as T;
}

/** Calls the API as the page does: same origin, browser cookies, through the Next proxy. */
export async function api<T>(page: Page, method: string, path: string, body?: unknown): Promise<{ status: number; body: T }> {
  return page.evaluate(async ([m, p, b]) => {
    const response = await fetch(`/api${p}`, { method: m as string, headers: b ? { 'Content-Type': 'application/json' } : {}, body: b ? JSON.stringify(b) : undefined });
    return { status: response.status, body: await response.json().catch(() => null) };
  }, [method, path, body] as const) as Promise<{ status: number; body: T }>;
}

export async function signIn(page: Page, account: Account) {
  await page.goto('/login');
  expect((await api(page, 'POST', '/auth/login', account)).status).toBe(200);
}

export async function newTraveler(page: Page, query: Record<string, string> = {}): Promise<Account> {
  const account = await fixture<Account>('user', query);
  await signIn(page, account);
  return account;
}

export function bookingUrl(hotel: Hotel, roomIds = hotel.rooms.map(room => room.roomId), guests = { adults: 2, childrenAges: [] as number[] }) {
  const selection = { hotelId: hotel.hotelId, roomIds, checkIn: hotel.checkIn, checkOut: hotel.checkOut, ...guests };
  return `/bookings/hotels/new?selection=${encodeURIComponent(JSON.stringify(selection))}`;
}

/** One hold for the given rooms through the real API, as the booking page sends it. */
export async function hold(page: Page, hotel: Hotel, rooms = hotel.rooms.map(room => ({ roomId: room.roomId, adults: 1, childrenAges: [] as number[] }))): Promise<string> {
  const held = await api<{ hotelBookingId: string }>(page, 'POST', '/hotel-bookings', { hotelId: hotel.hotelId, checkIn: hotel.checkIn, checkOut: hotel.checkOut, rooms });
  expect(held.status, JSON.stringify(held.body)).toBe(201);
  return held.body.hotelBookingId;
}

/** Hicham's real payment path: accept policies, create the payment, then Stripe's signed success webhook. */
export async function pay(page: Page, hotelBookingId: string) {
  expect((await api(page, 'POST', `/bookings/hotel/${hotelBookingId}/accept-policies`, { accepted: true })).status).toBe(200);
  const started = await api<{ payment: { stripePaymentIntentId: string } }>(page, 'POST', '/payments', { bookingType: 'hotel', bookingId: hotelBookingId });
  expect(started.status, JSON.stringify(started.body)).toBe(201);
  expect((await fixture<{ status: number }>('paid', { intent: started.body.payment.stripePaymentIntentId })).status).toBe(200);
}

export function dollars(cents: number) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);
}

/** Next briefly streams a hidden copy of the page outside <main>, so look only at what travelers see. */
export const main = (page: Page) => page.locator('#main-content');

export function room(page: Page, position: number, name: string) {
  return main(page).getByRole('group', { name: `Room ${position}: ${name}`, exact: true });
}
