import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { getModelToken } from '@nestjs/mongoose';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Model, Types } from 'mongoose';
import { BookingStatus } from '../src/common/enums/booking-status.enum';
import { UserRole } from '../src/common/enums/user-role.enum';
import { HotelBooking } from '../src/hotel-bookings/schemas/hotel-booking.schema';
import { Hotel } from '../src/hotels/schemas/hotel.schema';
import { ReviewsModule } from '../src/reviews/reviews.module';
import { Review } from '../src/reviews/schemas/review.schema';
import { AdminFixture, Session } from './admin-fixture';

// HTL-23: GET /api/hotel-bookings/:id/review, approved by the team leader in issue #141. The owner reads the review
// of exactly one reservation so it can be edited or deleted after a reload.
describe('HTL-23 review of one reservation', { concurrency: false }, () => {
  const fixture = new AdminFixture([ReviewsModule]);
  let alice: Session;
  let bob: Session;
  let hotels: Model<Hotel>;
  let bookings: Model<HotelBooking>;
  let reviews: Model<Review>;
  let hotelId: string;

  const http = () => fixture.http();
  const read = (bookingId: string, session?: Session) => {
    const call = http().get(`/api/hotel-bookings/${bookingId}/review`);
    return session ? call.set('Cookie', session.cookie) : call;
  };
  const write = (bookingId: string, body: object, session: Session) =>
    http().post(`/api/hotel-bookings/${bookingId}/review`).set('Cookie', session.cookie).send(body);

  /** A completed reservation as the booking module stores it. */
  async function stay(session: Session, checkIn: string, checkOut: string, status = BookingStatus.COMPLETED): Promise<string> {
    const [booking] = await bookings.create([{
      userId: new Types.ObjectId(session.userId),
      hotelId: new Types.ObjectId(hotelId),
      hotelName: 'Nile View Hotel',
      rooms: [{ roomId: new Types.ObjectId(), roomName: 'Deluxe King 204', pricePerNight: 12500, adults: 2, childrenAges: [], subtotal: 25000 }],
      checkIn,
      checkOut,
      nights: 2,
      totalPrice: 25000,
      currency: 'USD',
      status,
      bookingReference: `HTL-${new Types.ObjectId().toString().slice(-16).toUpperCase()}`,
      policySnapshot: { cancellationTiers: [], checkInTime: '14:00', checkOutTime: '11:00' },
    } as Partial<HotelBooking>]);
    return booking._id.toString();
  }

  before(async () => {
    await fixture.start('hotel-review-by-booking');
    hotels = fixture.app.get(getModelToken(Hotel.name));
    bookings = fixture.app.get(getModelToken(HotelBooking.name));
    reviews = fixture.app.get(getModelToken(Review.name));
  }, { timeout: 30 * 60_000 });
  after(() => fixture.stop());

  beforeEach(async () => {
    await fixture.reset();
    alice = await fixture.login('alice@example.com', UserRole.USER, 'Alice');
    bob = await fixture.login('bob@example.com', UserRole.USER, 'Bob');
    const [hotel] = await hotels.create([{ name: 'Nile View Hotel', city: 'Cairo', countryCode: 'EG', address: '1 Corniche St' }]);
    hotelId = hotel._id.toString();
  });

  it('returns the exact review of each reservation for two stays at the same hotel', async () => {
    const first = await stay(alice, '2026-09-01', '2026-09-03');
    const second = await stay(alice, '2026-10-01', '2026-10-03');
    const firstReview = (await write(first, { rating: 2, comment: 'September: noisy room.' }, alice).expect(201)).body;
    const secondReview = (await write(second, { rating: 5, comment: 'October: perfect.' }, alice).expect(201)).body;
    assert.notEqual(firstReview.reviewId, secondReview.reviewId);

    const a = (await read(first, alice).expect(200)).body;
    const b = (await read(second, alice).expect(200)).body;
    assert.deepEqual(a, firstReview);
    assert.deepEqual(b, secondReview);
    assert.equal(a.rating, 2);
    assert.equal(b.comment, 'October: perfect.');
    // The response is the existing ReviewDto: no reservation id or other new field.
    assert.deepEqual(Object.keys(b).sort(), ['author', 'comment', 'createdAt', 'hotelId', 'isHidden', 'rating', 'reply', 'reviewId', 'updatedAt']);
  });

  it('answers 404 when another traveler asks for my reservation\'s review', async () => {
    const mine = await stay(alice, '2026-09-01', '2026-09-03');
    await write(mine, { rating: 4 }, alice).expect(201);
    const response = await read(mine, bob).expect(404);
    assert.equal(response.body.statusCode, 404);
    assert.equal(JSON.stringify(response.body).includes('rating'), false);
  });

  it('answers 404 when the reservation has no review, and for an unknown reservation', async () => {
    const completed = await stay(alice, '2026-09-01', '2026-09-03');
    const confirmed = await stay(alice, '2027-01-10', '2027-01-12', BookingStatus.CONFIRMED);
    await read(completed, alice).expect(404);
    await read(confirmed, alice).expect(404);
    await read(new Types.ObjectId().toString(), alice).expect(404);
    assert.equal(await reviews.countDocuments(), 0);
  });

  it('still returns a hidden review to its author, and keeps guards and validation', async () => {
    const bookingId = await stay(alice, '2026-09-01', '2026-09-03');
    const created = (await write(bookingId, { rating: 3 }, alice).expect(201)).body;
    await reviews.updateOne({ _id: created.reviewId }, { $set: { isHidden: true } }).exec();
    assert.equal((await read(bookingId, alice).expect(200)).body.isHidden, true);

    await read(bookingId).expect(401);
    const admin = await fixture.login('admin2@example.com', UserRole.ADMIN, 'Admin');
    await read(bookingId, admin).expect(403);
    await read('not-an-id', alice).expect(400);
  });

  it('documents the endpoint in Swagger with HTL-23 (built in-process)', () => {
    const document = SwaggerModule.createDocument(fixture.app, new DocumentBuilder().build());
    const operation = document.paths['/api/hotel-bookings/{id}/review']?.get;
    assert.ok(operation, 'GET /api/hotel-bookings/{id}/review is documented');
    assert.match(operation.summary ?? '', /HTL-23/);
    assert.ok(operation.responses['200'] && operation.responses['404'] && operation.responses['401'] && operation.responses['403']);
    assert.ok(document.paths['/api/hotel-bookings/{id}/review']?.post, 'the existing POST is still documented');
  });
});
