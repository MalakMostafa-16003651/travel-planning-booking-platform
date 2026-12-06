import { expect, test } from '@playwright/test';
import { api, fixture, main, newTraveler, signIn, type Account, type Hotel } from './support';

const capacities = Array.from({ length: 11 }, () => '2').join(',');
const prices = Array.from({ length: 11 }, (_, index) => String(10000 + index * 1000)).join(',');

test('HTL-15 selects rooms across server pages and holds them together after going back', async ({ page }) => {
  const hotel = await fixture<Hotel>('hotel', { capacities, prices });
  await newTraveler(page);

  const first = hotel.rooms[0];
  const last = hotel.rooms[10];
  const stay = new URLSearchParams({ checkIn: hotel.checkIn, checkOut: hotel.checkOut, guests: '2' });
  const content = main(page);
  const checkbox = (name: string) => content.getByRole('checkbox', { name: new RegExp('^' + name + '\\s') });
  await page.goto('/hotels/' + hotel.hotelId + '?' + stay);
  const pager = content.getByRole('navigation', { name: 'Available room pages' });

  await expect(content.getByRole('checkbox')).toHaveCount(10);
  await checkbox(first.name).check();
  await pager.getByRole('link', { name: 'Next' }).click();
  await expect(page).toHaveURL(url => url.searchParams.get('roomPage') === '2');
  for (const [name, value] of stay) expect(new URL(page.url()).searchParams.get(name)).toBe(value);
  await expect(content.getByRole('checkbox')).toHaveCount(1);
  await checkbox(last.name).check();
  await expect(content.getByText('2 rooms selected', { exact: true })).toBeVisible();

  await pager.getByRole('link', { name: 'Previous' }).click();
  await expect(checkbox(first.name)).toBeChecked();
  await content.getByRole('link', { name: 'Continue to booking' }).click();
  await expect(page).toHaveURL(/\/bookings\/hotels\/new\?selection=/);

  await page.goBack();
  await expect(content.getByText('2 rooms selected', { exact: true })).toBeVisible();
  await expect(checkbox(first.name)).toBeChecked();

  await content.getByRole('link', { name: 'Continue to booking' }).click();
  await expect(content.getByRole('heading', { name: 'Who is staying?' })).toBeVisible();
  const adults = content.getByRole('spinbutton', { name: 'Adults', exact: true });
  await expect(adults).toHaveCount(2);
  await adults.nth(0).fill('1');
  await adults.nth(1).fill('1');
  await content.getByRole('button', { name: 'Hold rooms and continue to payment' }).click();
  await expect(page).toHaveURL(/\/checkout\/hotel\/[a-f\d]{24}$/);

  const { body, status } = await api<{ items: { rooms: { roomId: string }[] }[] }>(page, 'GET', '/hotel-bookings');
  expect(status).toBe(200);
  expect(body.items).toHaveLength(1);
  expect(body.items[0].rooms.map(room => room.roomId)).toEqual([first.roomId, last.roomId]);
});

test('HTL-04/05/06/08 availability pages keep the window and let the moderator manage room 11', async ({ page }) => {
  const hotel = await fixture<Hotel>('hotel', { capacities, prices });
  const moderator = await fixture<Account>('hotel-moderator', { hotelId: hotel.hotelId });
  await signIn(page, moderator);

  const dates = new URLSearchParams({ from: hotel.checkIn, to: hotel.checkOut });
  await page.goto('/moderator/hotel/availability?' + dates);
  const content = main(page);
  const pager = content.getByRole('navigation', { name: 'Room availability pages' });
  await expect(content.getByRole('heading', { level: 3 })).toHaveCount(10);
  await pager.getByRole('link', { name: 'Next' }).click();
  await expect(page).toHaveURL(url => url.searchParams.get('page') === '2');
  for (const [name, value] of dates) expect(new URL(page.url()).searchParams.get(name)).toBe(value);
  await expect(content.getByRole('heading', { level: 3 })).toHaveCount(1);

  await content.getByLabel('Block from', { exact: true }).fill(hotel.checkIn);
  await content.getByLabel('Block until (exclusive)', { exact: true }).fill(hotel.checkOut);
  await content.getByRole('button', { name: 'Block dates', exact: true }).click();
  await expect(content.getByRole('button', { name: 'Unblock', exact: true })).toBeVisible();

  await pager.getByRole('link', { name: 'Previous' }).click();
  await expect(content.getByRole('heading', { level: 3 })).toHaveCount(10);
  await page.goBack();
  await expect(content.getByRole('button', { name: 'Unblock', exact: true })).toBeVisible();
});

