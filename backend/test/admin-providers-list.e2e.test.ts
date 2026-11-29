import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { AdminModule } from '../src/admin/admin.module';
import { UserRole } from '../src/common/enums/user-role.enum';
import { AdminFixture, Session } from './admin-fixture';

describe('ACC-13/ACC-15 admin providers list', { concurrency: false }, () => {
  const fixture = new AdminFixture([AdminModule]);
  let admin: Session;
  let traveler: Session;

  const collection = (name: string) => fixture.connection.collection(name);
  const list = (query: string, session: Session | null = admin) => {
    const request = fixture.http().get(`/api/admin/providers${query}`);
    return session ? request.set('Cookie', session.cookie) : request;
  };
  const day = (n: number) => new Date(Date.UTC(2026, 10, n));

  before(() => fixture.start('admin-providers-list'), { timeout: 30 * 60_000 });
  after(() => fixture.stop());

  beforeEach(async () => {
    await fixture.reset();
    admin = await fixture.login('admin@example.com', UserRole.ADMIN);
    traveler = await fixture.login('nour@example.com');
    await collection('airlines').insertMany([
      { name: 'Nile Air', code: 'NA', isActive: true, createdAt: day(1) },
      { name: 'Delta Sky', code: 'DS', isActive: false, createdAt: day(2) },
      { name: 'Cairo Wings', code: 'CW1', isActive: true, createdAt: day(3) },
    ]);
    await collection('hotels').insertMany([
      { name: 'Cataract Hotel', city: 'Aswan', countryCode: 'EG', address: 'Corniche', isActive: true, createdAt: day(1) },
      { name: 'Sea View', city: 'Alexandria', countryCode: 'EG', address: 'Corniche', isActive: false, createdAt: day(2) },
    ]);
  });

  it('ACC-15: lists airlines, active and deactivated, newest first, with the IDs other admin routes use', async () => {
    const { body } = await list('?type=airline').expect(200);
    assert.equal(body.total, 3);
    assert.equal(body.page, 1);
    assert.equal(body.pageSize, 10);
    assert.equal(body.totalPages, 1);
    assert.deepEqual(body.items.map((item: { name: string }) => item.name), ['Cairo Wings', 'Delta Sky', 'Nile Air']);
    const delta = body.items[1];
    assert.equal(delta.type, 'airline');
    assert.equal(delta.code, 'DS');
    assert.equal(delta.isActive, false);
    assert.equal(delta.city, undefined);
    const stored = await collection('airlines').findOne({ code: 'DS' });
    assert.equal(delta.providerId, stored!._id.toString());
  });

  it('ACC-15: lists hotels with city and country, including deactivated ones', async () => {
    const { body } = await list('?type=hotel').expect(200);
    assert.equal(body.total, 2);
    assert.deepEqual(body.items.map((item: { name: string; city: string; countryCode: string; isActive: boolean; code?: string }) => [item.name, item.city, item.countryCode, item.isActive, item.code]), [
      ['Sea View', 'Alexandria', 'EG', false, undefined],
      ['Cataract Hotel', 'Aswan', 'EG', true, undefined],
    ]);
  });

  it('GEN-05: filters by status and searches name, code or city case-insensitively and literally', async () => {
    assert.deepEqual((await list('?type=airline&status=INACTIVE').expect(200)).body.items.map((item: { code: string }) => item.code), ['DS']);
    assert.deepEqual((await list('?type=airline&status=ACTIVE').expect(200)).body.items.map((item: { code: string }) => item.code), ['CW1', 'NA']);
    assert.deepEqual((await list('?type=airline&search=nile').expect(200)).body.items.map((item: { code: string }) => item.code), ['NA']);
    assert.deepEqual((await list('?type=airline&search=cw1').expect(200)).body.items.map((item: { code: string }) => item.code), ['CW1']);
    assert.deepEqual((await list('?type=hotel&search=ASWAN').expect(200)).body.items.map((item: { name: string }) => item.name), ['Cataract Hotel']);
    assert.equal((await list('?type=airline&search=.*').expect(200)).body.total, 0, 'regular-expression characters are matched literally');
    assert.equal((await list('?type=hotel&search=nile').expect(200)).body.total, 0, 'hotel search does not match airline names');
  });

  it('GEN-05: pages of ten with a stable order and totalPages', async () => {
    const same = day(10);
    await collection('hotels').insertMany(Array.from({ length: 11 }, (_, index) => (
      { name: `Hotel ${String(index).padStart(2, '0')}`, city: 'Cairo', countryCode: 'EG', address: 'Street', isActive: true, createdAt: same })));
    const first = (await list('?type=hotel').expect(200)).body;
    const second = (await list('?type=hotel&page=2').expect(200)).body;
    assert.equal(first.total, 13);
    assert.equal(first.totalPages, 2);
    assert.equal(first.items.length, 10);
    assert.equal(second.items.length, 3);
    const ids = [...first.items, ...second.items].map((item: { providerId: string }) => item.providerId);
    assert.equal(new Set(ids).size, 13, 'no provider appears on two pages');
    assert.deepEqual((await list('?type=hotel&page=2').expect(200)).body.items, second.items, 'the same page twice gives the same rows');
    assert.equal((await list('?type=hotel&page=3').expect(200)).body.items.length, 0);
  });

  it('ACC-13: the listed providerId creates a moderator for that provider', async () => {
    const [nileAir] = (await list('?type=airline&search=nile').expect(200)).body.items;
    const response = await fixture.http().post('/api/admin/moderators').set('Cookie', admin.cookie).send({
      name: 'Nile Air Desk', email: 'desk@nileair.example', role: 'AIRLINE_MODERATOR', providerId: nileAir.providerId, temporaryPassword: 'Temporary2026',
    }).expect(201);
    assert.equal(response.body.providerId, nileAir.providerId);
    assert.equal(response.body.providerName, 'Nile Air');
  });

  it('GEN-13: rejects a missing or unknown type and invalid paging or filters', async () => {
    await list('').expect(400);
    await list('?type=train').expect(400);
    await list('?type=airline&page=0').expect(400);
    await list('?type=airline&status=OPEN').expect(400);
  });

  it('ACC-13/ACC-15: only administrators can list providers', async () => {
    await list('?type=airline', null).expect(401);
    await list('?type=airline', traveler).expect(403);
  });

  it('lists the endpoint in Swagger with its requirement IDs', async () => {
    const document = (await fixture.http().get('/api/docs-json').expect(200)).body;
    assert.match(document.paths['/api/admin/providers'].get.summary, /^ACC-13\/ACC-15/);
  });
});
