import { EmptyState } from '@/components/ui/empty-state';
import { LinkButton } from '@/features/hotel-bookings/link-button';

// Also what a traveler sees for someone else's reservation (ACC-11): its existence is never confirmed.
export default function HotelReservationNotFound() {
  return (
    <section className="stack" aria-labelledby="reservation-not-found">
      <h1 id="reservation-not-found" className="m-0">Reservation not found</h1>
      <EmptyState
        title="We could not find this reservation in your account"
        description="Check the link, or open it from your hotel reservations."
        action={<LinkButton href="/bookings/hotels">Your hotel reservations</LinkButton>}
      />
    </section>
  );
}
