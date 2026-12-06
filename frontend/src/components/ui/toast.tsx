'use client';

import { CheckCircle2, X } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

type Toast = { id: number; message: string };
const ToastContext = createContext<(message: string) => void>(() => {});

const VISIBLE_MS = 4000;

/**
 * Short confirmations ("Booking reference copied") in the corner, read out politely by screen readers.
 * Use them for success only; errors stay next to what failed so they are not missed.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(0);
  const dismiss = useCallback((id: number) => setToasts(current => current.filter(toast => toast.id !== id)), []);
  const show = useCallback((message: string) => {
    nextId.current += 1;
    const id = nextId.current;
    setToasts(current => [...current.slice(-2), { id, message }]);
  }, []);

  return (
    <ToastContext.Provider value={show}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-4 bottom-4 z-50 grid justify-items-center gap-2 sm:inset-x-auto sm:right-6 sm:justify-items-end">
        {toasts.map(toast => <ToastItem key={toast.id} toast={toast} onDismiss={dismiss} />)}
      </div>
    </ToastContext.Provider>
  );
}

function ToastItem({ toast, onDismiss }: { toast: Toast; onDismiss: (id: number) => void }) {
  useEffect(() => {
    const timer = window.setTimeout(() => onDismiss(toast.id), VISIBLE_MS);
    return () => window.clearTimeout(timer);
  }, [toast.id, onDismiss]);
  return (
    <div className="pointer-events-auto flex max-w-sm items-center gap-3 rounded-full bg-ink py-2 pl-4 pr-2 text-sm font-medium text-white shadow-float">
      <CheckCircle2 size={18} aria-hidden="true" className="shrink-0 text-sand" />
      <span>{toast.message}</span>
      <button type="button" onClick={() => onDismiss(toast.id)} aria-label="Dismiss" className="grid size-8 place-items-center rounded-full text-white/80 hover:bg-white/10 focus-visible:outline-sand">
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

export function useToast(): (message: string) => void {
  return useContext(ToastContext);
}
