'use client';
import { useEffect, useState, type ReactNode } from 'react';
import { canonicalContentPath, canonicalContentRoute, contentRevision, publicApiPath, type PublicContentKind } from './revision';

/** Cached client payloads and bfcache restores also recheck public visibility before showing the content. */
export function PublicContentBoundary({ kind, id, revision, children }: {
  kind: PublicContentKind; id: string; revision: string; children: ReactNode;
}) {
  const [status, setStatus] = useState<'checking' | 'visible' | 'unavailable'>('checking');
  useEffect(() => {
    let active = true;
    let pending: AbortController | null = null;
    const check = async () => {
      pending?.abort();
      const controller = new AbortController(); pending = controller;
      setStatus('checking');
      try {
        const response = await fetch('/api' + publicApiPath(kind, id), {
          credentials: 'omit', cache: 'no-store', signal: controller.signal,
        });
        if (!active || controller.signal.aborted) return;
        if (!response.ok) { setStatus('unavailable'); return; }
        const current = await contentRevision(await response.json());
        if (!active || controller.signal.aborted) return;
        if (current !== revision) { window.location.replace(canonicalContentPath(kind, id) + window.location.search + window.location.hash); return; }
        setStatus('visible');
      } catch { if (active && !controller.signal.aborted) setStatus('unavailable'); }
    };
    const visible = () => { if (!document.hidden) void check(); };
    void check();
    window.addEventListener('pageshow', visible); window.addEventListener('focus', visible);
    document.addEventListener('visibilitychange', visible);
    return () => { active = false; pending?.abort(); window.removeEventListener('pageshow', visible);
      window.removeEventListener('focus', visible); document.removeEventListener('visibilitychange', visible); };
  }, [kind, id, revision]);
  return <>
    {status === 'checking' && <p role="status">Checking that this content is still public…</p>}
    {status === 'unavailable' && <section className="stack"><h1>Content unavailable</h1><p>This content is no longer public, or the service is temporarily unavailable.</p><a href={canonicalContentPath(kind, id)}>Check again</a></section>}
    <div hidden={status !== 'visible'}>{children}</div>
  </>;
}

/** Public detail anchors make a server request, so Next's browser Router Cache cannot skip the fresh gate. */
export function PublicContentNavigation() {
  useEffect(() => {
    const visit = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (!(anchor instanceof HTMLAnchorElement) || anchor.target || anchor.hasAttribute('download')) return;
      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin || !canonicalContentRoute(url.pathname)) return;
      event.preventDefault(); event.stopPropagation(); window.location.assign(url.href);
    };
    document.addEventListener('click', visit, true);
    return () => document.removeEventListener('click', visit, true);
  }, []);
  return null;
}
