/** A grey placeholder in the shape of content that is still loading. Pair it with one visible or screen-reader status. */
export function Skeleton({ className = '' }: { className?: string }) {
  return <span aria-hidden="true" className={`block rounded-control bg-border/70 motion-safe:animate-pulse ${className}`} />;
}

/** A ticket-shaped card placeholder. */
export function SkeletonCard({ className = '' }: { className?: string }) {
  return (
    <div aria-hidden="true" className={`grid gap-4 rounded-card border border-border bg-card p-6 shadow-card ${className}`}>
      <Skeleton className="h-3 w-24" />
      <div className="flex items-center justify-between gap-6">
        <Skeleton className="h-9 w-20" />
        <Skeleton className="h-0.5 flex-1" />
        <Skeleton className="h-9 w-20" />
      </div>
      <div className="flex justify-between gap-6">
        <Skeleton className="h-4 w-28" />
        <Skeleton className="h-4 w-28" />
      </div>
    </div>
  );
}
