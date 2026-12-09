// npm run test:demo — the demo seeder's database guard (no database needed).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { demoTargetRefusal } from './demo-target.mjs';

const demo = 'mongodb+srv://seed:secret@cluster0.example.net/travel-booking-demo?retryWrites=true';

test('refuses a missing URI or one without a database name', () => {
  assert.match(demoTargetRefusal(undefined, null), /Set DEMO_MONGODB_URI/);
  assert.match(demoTargetRefusal('', null), /Set DEMO_MONGODB_URI/);
  assert.match(demoTargetRefusal('mongodb+srv://seed:secret@cluster0.example.net/', null), /Set DEMO_MONGODB_URI/);
  assert.match(demoTargetRefusal('not a uri', null), /Set DEMO_MONGODB_URI/);
});

test('refuses a database whose name does not say demo', () => {
  assert.match(demoTargetRefusal('mongodb+srv://u:p@cluster0.example.net/travel-booking', null), /does not contain "demo"/);
});

test('refuses the team database however the root .env writes MONGODB_URI', () => {
  const same = 'mongodb+srv://team:other@Cluster0.Example.net/travel-booking-demo?w=majority';
  for (const line of [
    `MONGODB_URI=${same}`,
    `MONGODB_URI = ${same}`, // the case Malak reproduced
    `MONGODB_URI   =   ${same}   `,
    `MONGODB_URI="${same}"`,
    `MONGODB_URI = '${same}'`,
    `export MONGODB_URI=${same}`,
    `# a comment\nPORT=3000\nMONGODB_URI = ${same}\n`,
  ]) {
    assert.match(demoTargetRefusal(demo, line) ?? 'allowed', /same database/, line);
  }
});

test('allows a different database or a different cluster', () => {
  assert.equal(demoTargetRefusal(demo, 'MONGODB_URI = mongodb+srv://team:x@cluster0.example.net/travel-booking'), null);
  assert.equal(demoTargetRefusal(demo, 'MONGODB_URI=mongodb+srv://team:x@other.example.net/travel-booking-demo'), null);
  assert.equal(demoTargetRefusal(demo, '# MONGODB_URI=' + demo), null);
  assert.equal(demoTargetRefusal(demo, null), null);
});
