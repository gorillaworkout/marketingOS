'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/dashboard';

/** "Daily PDF" button with a small popover for the report's inputs; downloads the PDF from `href`. */
export function PdfReportButton({ label = 'Daily PDF', title, href, body, children, disabled, width = 'w-80', size = 'md' }: {
  label?: string;
  size?: 'sm' | 'md';
  /** When set, the PDF is requested with POST and this JSON body (keeps figures out of the URL). */
  body?: Record<string, unknown>;
  title: string;
  /** Null while the inputs are invalid. */
  href: string | null;
  children: ReactNode;
  disabled?: boolean;
  width?: string;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => { if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', escape); };
  }, [open]);

  const download = async () => {
    if (!href) return;
    setBusy(true);
    setError('');
    try {
      const response = body
        ? await fetch(href, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        : await fetch(href);
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || `Could not build the PDF (HTTP ${response.status})`);
      }
      const blob = await response.blob();
      const name = /filename="([^"]+)"/.exec(response.headers.get('Content-Disposition') ?? '')?.[1] ?? 'report.pdf';
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = name;
      link.click();
      URL.revokeObjectURL(url);
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not build the PDF');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div ref={ref} className="relative">
      <Button size={size} onClick={() => setOpen(value => !value)} disabled={disabled} aria-expanded={open} aria-haspopup="dialog">{label}</Button>
      {open && (
        <div role="dialog" aria-label={title} className={`absolute right-0 z-30 mt-2 ${width} max-w-[calc(100vw-2rem)] space-y-3 rounded-[var(--mos-radius-panel)] border border-[var(--mos-border)] bg-[var(--mos-surface)] p-4 shadow-xl`}>
          <p className="text-sm font-semibold text-[var(--mos-text)]">{title}</p>
          {children}
          {error && <p className="text-xs text-red-300">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button size="sm" variant="primary" onClick={() => void download()} disabled={!href || busy}>{busy ? 'Building…' : 'Download PDF'}</Button>
          </div>
        </div>
      )}
    </div>
  );
}

export function PdfField({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block space-y-1 text-xs text-[var(--mos-text-muted)]">
      <span>{label}</span>
      {children}
      {hint && <span className="block text-[10px] text-[var(--mos-text-faint)]">{hint}</span>}
    </label>
  );
}
