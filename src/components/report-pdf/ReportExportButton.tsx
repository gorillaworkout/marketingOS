'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/dashboard';
import { EXPORT_PERIODS, EXPORT_PERIOD_LABELS, exportRange, rangeCutNote, type ExportFormat, type ExportPeriod } from '@/lib/report-export-period';

const todayWib = () => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
const FORMATS: Array<[ExportFormat, string]> = [['pdf', 'PDF'], ['xlsx', 'Excel']];

/** Popover that exports the report for the day, week or month around `date`, as PDF or Excel. */
export function ReportExportButton({ title, date, request, dayNote, disabled }: {
  title: string;
  date: string;
  /** The download request for a period and format. */
  request: (period: ExportPeriod, format: ExportFormat) => { url: string; body?: Record<string, unknown> };
  /** Extra line under the range when the daily period is picked. */
  dayNote?: ReactNode;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [period, setPeriod] = useState<ExportPeriod>('day');
  const [format, setFormat] = useState<ExportFormat>('pdf');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  const range = exportRange(period, date, todayWib());

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => { if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', escape); };
  }, [open]);

  const download = async () => {
    if (!range) return;
    setBusy(true);
    setError('');
    try {
      const { url, body } = request(period, format);
      const response = body ? await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) : await fetch(url);
      if (!response.ok) {
        const failure = await response.json().catch(() => ({}));
        throw new Error(failure.error || `Could not build the file (HTTP ${response.status})`);
      }
      const blob = await response.blob();
      const name = /filename="([^"]+)"/.exec(response.headers.get('Content-Disposition') ?? '')?.[1] ?? `report.${format}`;
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = name;
      link.click();
      URL.revokeObjectURL(link.href);
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not build the file');
    } finally {
      setBusy(false);
    }
  };

  const choice = (active: boolean) => `h-8 flex-1 cursor-pointer rounded-[var(--mos-radius-control)] border px-2 text-xs font-medium transition duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--mos-accent-ring)] ${active ? 'border-[var(--mos-accent)] bg-[var(--mos-accent)]/15 text-[var(--mos-text)]' : 'border-[var(--mos-border)] bg-[var(--mos-panel)] text-[var(--mos-text-muted)] hover:border-[var(--mos-border-strong)] hover:text-[var(--mos-text)]'}`;
  const contents = period === 'day'
    ? (format === 'pdf' ? 'The daily report for this day.' : 'One sheet with the daily report for this day.')
    : (format === 'pdf' ? 'A recap with one row per day and the total.' : 'A Summary sheet with one row per day and the total, then one sheet per day.');

  return (
    <div ref={ref} className="relative">
      <Button size="sm" onClick={() => setOpen(value => !value)} disabled={disabled} aria-expanded={open} aria-haspopup="dialog">Export</Button>
      {open && (
        <div role="dialog" aria-label={title} className="absolute right-0 z-30 mt-2 w-80 max-w-[calc(100vw-2rem)] space-y-3 rounded-[var(--mos-radius-panel)] border border-[var(--mos-border)] bg-[var(--mos-surface)] p-4 shadow-xl">
          <p className="text-sm font-semibold text-[var(--mos-text)]">{title}</p>
          <div className="space-y-1.5">
            <p className="text-xs text-[var(--mos-text-muted)]">Period</p>
            <div role="radiogroup" aria-label="Period" className="flex gap-1.5">
              {EXPORT_PERIODS.map(value => <button key={value} type="button" role="radio" aria-checked={period === value} className={choice(period === value)} onClick={() => setPeriod(value)}>{EXPORT_PERIOD_LABELS[value]}</button>)}
            </div>
          </div>
          <div className="space-y-1.5">
            <p className="text-xs text-[var(--mos-text-muted)]">Format</p>
            <div role="radiogroup" aria-label="Format" className="flex gap-1.5">
              {FORMATS.map(([value, label]) => <button key={value} type="button" role="radio" aria-checked={format === value} className={choice(format === value)} onClick={() => setFormat(value)}>{label}</button>)}
            </div>
          </div>
          <div className="rounded-[var(--mos-radius-control)] border border-[var(--mos-border-subtle)] bg-[var(--mos-panel)] px-3 py-2 text-xs leading-5">
            <p className="font-medium text-[var(--mos-text)]">{range ? range.label : 'Pick a date that is not in the future'}</p>
            <p className="text-[var(--mos-text-muted)]">{contents}</p>
            {range && rangeCutNote(range) && <p className="text-[var(--mos-text-faint)]">{rangeCutNote(range)}</p>}
            {period === 'day' && dayNote && <p className="text-[var(--mos-text-faint)]">{dayNote}</p>}
          </div>
          {error && <p className="text-xs text-red-300">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button size="sm" variant="primary" onClick={() => void download()} disabled={!range || busy}>{busy ? 'Building…' : `Download ${format === 'pdf' ? 'PDF' : 'Excel'}`}</Button>
          </div>
        </div>
      )}
    </div>
  );
}
