'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Pagination } from '@/components/data-table';

const PAGE_SIZE = 10;

/** These collections are complete nested arrays, independent of the API's paged search lists. */
export function useNestedListPage<T>(items: readonly T[]) {
  const [requestedPage, setPage] = useState(1);
  const totalPages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const page = Math.min(requestedPage, totalPages);
  const start = (page - 1) * PAGE_SIZE;

  useEffect(() => {
    setPage(current => Math.min(current, totalPages));
  }, [totalPages]);

  return {
    visible: items.slice(start, start + PAGE_SIZE),
    pagination: { page, totalPages, total: items.length, pageSize: PAGE_SIZE, onPageChange: setPage },
    showAppendedItem: () => setPage(Math.ceil((items.length + 1) / PAGE_SIZE)),
  };
}

type Controls = ReturnType<typeof useNestedListPage>['pagination'] & { label: string; disabled?: boolean };

export function NestedListPagination(props: Controls) {
  return props.totalPages > 1 ? <Pagination {...props} /> : null;
}

/** Read-only rows arrive as server-rendered elements, with independent paging for each list. */
export function PagedItineraryList({ children, className, label }: {
  children: ReactNode[];
  className: string;
  label: string;
}) {
  const { visible, pagination } = useNestedListPage(children);
  return (
    <>
      <ul className={className}>{visible}</ul>
      <NestedListPagination {...pagination} label={label} />
    </>
  );
}
