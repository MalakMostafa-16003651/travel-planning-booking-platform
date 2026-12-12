import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AIRPORT_SEEDS } from '../src/airports/airport-seeds';
import { CITY_SEEDS } from '../src/reference-data/reference-seeds';

test('the current official Luxor records retain their source city id, IATA code and IANA zone', () => {
  assert.equal(CITY_SEEDS.length, 9);
  assert.equal(AIRPORT_SEEDS.length, 9);
  assert.deepEqual(CITY_SEEDS.find(city => city.cityId === 'luxor'), { cityId: 'luxor', name: 'Luxor', countryCode: 'EG' });
  assert.deepEqual(AIRPORT_SEEDS.find(airport => airport.code === 'LXR'), {
    code: 'LXR', name: 'Luxor Airport', city: 'Luxor', country: 'Egypt', timeZone: 'Africa/Cairo',
  });
  assert.equal(new Set(CITY_SEEDS.map(city => city.cityId)).size, CITY_SEEDS.length);
  assert.equal(new Set(AIRPORT_SEEDS.map(airport => airport.code)).size, AIRPORT_SEEDS.length);
  for (const airport of AIRPORT_SEEDS) {
    assert.ok(CITY_SEEDS.some(city => city.name === airport.city));
    assert.doesNotThrow(() => new Intl.DateTimeFormat('en-GB', { timeZone: airport.timeZone }));
  }
});
