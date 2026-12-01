import { EmptyState } from '@/components/ui/empty-state';
import { ErrorAlert } from '@/components/ui/error-alert';
import { LinkButton } from './link-button';

/** Hotel reservations belong to travelers; the backend answers 403 for every other role. */
export function TravelerOnly() {
  return (
    <section className="stack" aria-labelledby="hotel-traveler-only">
      <h1 id="hotel-traveler-only" className="m-0">Access denied</h1>
      <p className="m-0">Only traveler accounts can book hotels. Sign in with a traveler account to continue.</p>
      <div><LinkButton href="/" variant="secondary">Back to home</LinkButton></div>
    </section>
  );
}

/** The selection is missing, malformed or no longer bookable. Always offers a way back to choosing rooms. */
export function SelectionProblem({ title, message, href = '/hotels', action = 'Search hotels' }: { title: string; message: string; href?: string; action?: string }) {
  return (
    <section className="stack" aria-labelledby="book-hotel">
      <h1 id="book-hotel" className="m-0">Book a hotel</h1>
      <EmptyState title={title} description={message} action={<LinkButton href={href}>{action}</LinkButton>} />
    </section>
  );
}

export function LoadFailed({ message, retryHref, title = 'Book a hotel' }: { message: string; retryHref: string; title?: string }) {
  return (
    <section className="stack">
      <h1 className="m-0">{title}</h1>
      <ErrorAlert title="This page could not be loaded" message={message} />
      {/* A full page load, so the failed server response is not reused from the router cache. */}
      <div><a href={retryHref}>Try again</a></div>
    </section>
  );
}
