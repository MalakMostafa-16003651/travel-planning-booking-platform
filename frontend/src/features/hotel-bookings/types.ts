// Wire types for backend/src/hotel-bookings (HotelBookingDto, HotelBookingPageDto, CreateHotelBookingDto).
// Field names and units are the backend's own: every amount here is integer platform-currency minor units,
// and checkIn/checkOut are date-only YYYY-MM-DD with an exclusive check-out.

import type { BookingStatus } from '@/components/booking/booking-status';

export type HotelBookingGroup = 'UPCOMING' | 'PAST' | 'CANCELLED';

/** backend/src/payments/payment-status.enum.ts RefundStatus (PAY-03 sheet values). */
export type RefundStatus = 'PENDING' | 'REFUNDED' | 'FAILED';

export interface HotelBookingRoomRequest {
  roomId: string;
  adults: number;
  /** One age per child, 0-17. */
  childrenAges: number[];
}

/** POST /api/hotel-bookings: one request for every room, held together (HTL-16, HTL-18). */
export interface CreateHotelBookingRequest {
  hotelId: string;
  checkIn: string;
  checkOut: string;
  rooms: HotelBookingRoomRequest[];
}

export interface HotelBookingRoom {
  roomId: string;
  roomName: string;
  /** Price per night frozen at booking time, minor units. */
  pricePerNight: number;
  adults: number;
  childrenAges: number[];
  /** nights x pricePerNight, minor units. */
  subtotal: number;
}

export interface HotelCancellationTier {
  daysBeforeCheckIn: number;
  refundPercentage: number;
}

export interface HotelPolicySnapshot {
  cancellationTiers: HotelCancellationTier[];
  checkInTime: string;
  checkOutTime: string;
}

export interface HotelBooking {
  hotelBookingId: string;
  userId: string;
  hotelId: string;
  hotelName: string;
  status: BookingStatus;
  /** Only after backend-verified payment (HTL-17). */
  bookingReference?: string;
  rooms: HotelBookingRoom[];
  checkIn: string;
  checkOut: string;
  nights: number;
  guestCount: number;
  /** Minor units. */
  totalPrice: number;
  currency: string;
  policy: HotelPolicySnapshot;
  /** Set while PENDING. */
  holdExpiresAt?: string;
  paymentId?: string;
  cancelledAt?: string;
  cancelledBy?: 'USER' | 'HOTEL';
  /** Minor units. */
  refundAmount?: number;
  refundId?: string;
  refundStatus?: RefundStatus;
  completedAt?: string;
  createdAt: string;
}

/** GET /api/hotel-bookings/:id/cancellation-quote (HTL-21). Amounts in minor units. */
export interface HotelCancellationQuote {
  hotelBookingId: string;
  totalPrice: number;
  currency: string;
  daysBeforeCheckIn: number;
  refundPercentage: number;
  refundAmount: number;
  /** Five minutes after issue. */
  expiresAt: string;
  /** Sent back unmodified with { confirmed: true } to cancel. */
  quoteToken: string;
}

/** Hotel booking lists omit totalPages; derive it from total and pageSize. */
export interface HotelBookingPage {
  items: HotelBooking[];
  page: number;
  pageSize: number;
  total: number;
}
