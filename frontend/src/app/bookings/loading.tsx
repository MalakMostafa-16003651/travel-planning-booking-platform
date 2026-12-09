import { Skeleton, SkeletonCard } from '@/components/ui/skeleton';

// Shown while any /bookings page loads its data on the server.
export default function BookingsLoading() {
  return (
    <div className="stack">
      <p role="status" className="sr-only">Loading your bookings…</p>
      <div className="grid gap-3">
        <Skeleton className="h-3 w-28" />
        <Skeleton className="h-10 w-64 max-w-full" />
      </div>
      <SkeletonCard />
      <SkeletonCard />
    </div>
  );
}
