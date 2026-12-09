import type { ReactNode } from "react";

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="grid justify-items-center gap-3 rounded-card border border-dashed border-border bg-card px-6 py-10 text-center">
      <p className="m-0 font-heading text-lg font-semibold text-ink">{title}</p>
      {description && <p className="m-0 max-w-prose text-sm text-muted">{description}</p>}
      {action}
    </div>
  );
}
