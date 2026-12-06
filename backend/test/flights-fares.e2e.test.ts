import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';

import { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { getConnectionToken, MongooseModule } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { Connection, Types } from 'mongoose';

import { FlightStatus } from '../src/common/enums/flight-status.enum';
import { FlightsModule } from '../src/flights/flights.module';
import { FlightsService } from '../src/flights/flights.service';

const D1 = '2027-12-10';
const D2 = '2027-12-11';
const D3 = '2027-12-12';

describe('Flexible dates: lowest fare per day (e2e)', { concurrency: false }, () => {
  let replicaSet: MongoMemoryReplSet;
  let app: INestApplication;
  let connection: Connection;
  let flights: FlightsService;

  const ids = { CAI: new Types.ObjectId(), DXB: new Types.ObjectId() };
  const airlineId = new Types.ObjectId();
  const inactiveAirlineId = new Types.ObjectId();

  async function seed(number: string, date: string, hour: number, price: number, options: { seatsLeft?: number; status?: FlightStatus; airline?: Types.ObjectId; cabinClass?: string } = {}) {
    const departureAt = new Date(`${date}T${String(hour).padStart(2, '0')}:00:00.000Z`);
    const flightId = new Types.ObjectId();
    await connection.collection('flights').insertOne({
      _id: flightId, airlineId: options.airline ?? airlineId, flightNumber: number, status: options.status ?? FlightStatus.SCHEDULED,
      departureAt, arrivalAt: new Date(departureAt.getTime() + 4 * 3600_000),
      departureAirportId: ids.CAI, arrivalAirportId: ids.DXB, departureLocalDate: date,
    });
    await connection.collection('cabininventories').insertOne({
      _id: new Types.ObjectId(), flightId, cabinClass: options.cabinClass ?? 'ECONOMY', totalSeats: 10, bookedSeats: 10 - (options.seatsLeft ?? 10), heldSeats: 0,
      price, baggageAllowanceCount: 1, baggageMaxWeightKg: 23,
    });
  }

  before(async () => {
    replicaSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, storageEngine: 'wiredTiger' },
      binary: { downloadDir: resolve(process.cwd(), 'node_modules/.cache/mongodb-binaries') },
    });
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, skipProcessEnv: true, load: [() => ({ JWT_SECRET: randomBytes(48).toString('hex') })] }),
        MongooseModule.forRoot(replicaSet.getUri('flights-fares-test')),
        FlightsModule,
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    connection = app.get<Connection>(getConnectionToken());
    flights = app.get(FlightsService);
  });

  beforeEach(async () => {
    await Promise.all(['flights', 'cabininventories', 'airports', 'airlines'].map((name) => connection.collection(name).deleteMany({})));
    // Airports in UTC so a flight at 08:00Z is on its UTC date.
    await connection.collection('airports').insertMany([
      { _id: ids.CAI, code: 'CAI', name: 'Cairo International', city: 'Cairo', country: 'Egypt', timeZone: 'UTC' },
      { _id: ids.DXB, code: 'DXB', name: 'Dubai International', city: 'Dubai', country: 'UAE', timeZone: 'UTC' },
    ]);
    await connection.collection('airlines').insertMany([
      { _id: airlineId, name: 'Test Air', code: 'TA', isActive: true, baggagePolicy: { pricePerExtraBag: 1000, maxExtraBagsPerPassenger: 1 }, cancellationTiers: [] },
      { _id: inactiveAirlineId, name: 'Closed Air', code: 'CA', isActive: false, baggagePolicy: { pricePerExtraBag: 1000, maxExtraBagsPerPassenger: 1 }, cancellationTiers: [] },
    ]);
  });

  after(async () => {
    await app?.close();
    await replicaSet?.stop();
  });

  const query = { departureAirportCode: 'CAI', arrivalAirportCode: 'DXB', from: D1, to: D3 };

  it('returns the lowest Economy fare for each day that has an available flight, in date order', async () => {
    await seed('TA1', D1, 8, 30000);
    await seed('TA2', D1, 12, 25000);   // cheaper flight on the same day wins
    await seed('TA3', D3, 8, 41000);    // D2 has no flights: it is left out
    assert.deepEqual(await flights.lowestFaresByDate(query), [
      { date: D1, lowestFare: 25000 },
      { date: D3, lowestFare: 41000 },
    ]);
  });

  it('ignores cancelled flights, sold-out cabins, other cabin classes and inactive airlines', async () => {
    await seed('TA4', D1, 8, 10000, { status: FlightStatus.CANCELLED });
    await seed('TA5', D1, 9, 11000, { seatsLeft: 0 });
    await seed('TA6', D1, 10, 12000, { cabinClass: 'BUSINESS' });
    await seed('CA7', D1, 11, 13000, { airline: inactiveAirlineId });
    await seed('TA8', D2, 8, 50000);
    assert.deepEqual(await flights.lowestFaresByDate(query), [{ date: D2, lowestFare: 50000 }]);
  });

  it('returns an empty list, not an error, when nothing matches', async () => {
    assert.deepEqual(await flights.lowestFaresByDate(query), []);
  });

  it('rejects a reversed range, a range over 14 days, unknown airports and identical airports', async () => {
    await assert.rejects(() => flights.lowestFaresByDate({ ...query, from: D3, to: D1 }));
    await assert.rejects(() => flights.lowestFaresByDate({ ...query, from: '2027-12-01', to: '2027-12-20' }));
    await assert.rejects(() => flights.lowestFaresByDate({ ...query, arrivalAirportCode: 'XXX' }));
    await assert.rejects(() => flights.lowestFaresByDate({ ...query, arrivalAirportCode: 'CAI' }));
  });
});
