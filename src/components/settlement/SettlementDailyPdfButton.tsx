'use client';

import { useState } from 'react';
import { TextArea, TextInput } from '@/components/ui/dashboard';
import { PdfField, PdfReportButton } from '@/components/report-pdf/PdfReportButton';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SHIFTS = ['s1', 's2', 's3'] as const;
const todayWib = () => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
type ShiftRow = 'adj' | 'recon' | 'err';
const ROWS: Array<[ShiftRow, string]> = [['adj', 'Adjustment / bank charges (IDR)'], ['recon', 'Reconciliation difference (IDR)'], ['err', 'Errors']];

/** SLA Report Settlement PDF: hits, processing time and amounts come from the uploads; bank figures are typed here. */
export function SettlementDailyPdfButton({ defaultDate }: { defaultDate?: string }) {
  const [date, setDate] = useState(defaultDate && DATE_RE.test(defaultDate) ? defaultDate : todayWib());
  const [fields, setFields] = useState<Record<string, string>>({});
  const set = (key: string, value: string) => setFields(current => ({ ...current, [key]: value }));
  const numeric = (key: string, placeholder = '0') => (
    <TextInput inputMode="decimal" placeholder={placeholder} value={fields[key] ?? ''} onChange={e => set(key, e.target.value)} className="text-right tabular-nums" />
  );
  return (
    <PdfReportButton
      label="Daily SLA PDF"
      size="sm"
      width="w-[26rem]"
      title="SLA Report Settlement (PDF)"
      href={DATE_RE.test(date) ? '/api/settlement-report/daily-pdf' : null}
      body={{ date, ...fields }}
    >
      <p className="text-[11px] leading-4 text-[var(--mos-text-faint)]">Hits, amounts and processing time come from the uploaded CRM and MT5 files (06:00 to 06:00 WIB). Fields left blank use the figures saved in the Daily report tab, which also has bank totals and refunds.</p>
      <div className="grid grid-cols-2 gap-3">
        <PdfField label="Report date"><TextInput type="date" value={date} onChange={e => setDate(e.target.value)} /></PdfField>
        <PdfField label="Opening bank balance (IDR)">{numeric('opening', 'Not entered')}</PdfField>
      </div>
      <div className="space-y-2">
        <div className="grid grid-cols-[1fr_repeat(3,5.5rem)] gap-1.5 text-[10px] uppercase tracking-wide text-[var(--mos-text-faint)]">
          <span />{SHIFTS.map((shift, index) => <span key={shift} className="text-right">Shift {index + 1}</span>)}
        </div>
        {ROWS.map(([row, label]) => (
          <div key={row} className="grid grid-cols-[1fr_repeat(3,5.5rem)] items-center gap-1.5">
            <span className="text-xs text-[var(--mos-text-muted)]">{label}</span>
            {SHIFTS.map(shift => <div key={shift}>{numeric(`${row}_${shift}`)}</div>)}
          </div>
        ))}
      </div>
      <PdfField label="Withdrawal note" hint="Printed beside the total withdrawal, e.g. incl. KBI Depo 2.5 bio.">
        <TextInput value={fields.wdNote ?? ''} maxLength={120} onChange={e => set('wdNote', e.target.value)} />
      </PdfField>
      <div className="grid grid-cols-2 gap-3">
        <PdfField label="Prepared by"><TextInput value={fields.preparedBy ?? ''} maxLength={80} onChange={e => set('preparedBy', e.target.value)} /></PdfField>
        <PdfField label="Approved by"><TextInput value={fields.approvedBy ?? ''} maxLength={80} onChange={e => set('approvedBy', e.target.value)} /></PdfField>
      </div>
      <PdfField label="Notes"><TextArea rows={2} className="min-h-0" value={fields.notes ?? ''} maxLength={600} onChange={e => set('notes', e.target.value)} /></PdfField>
    </PdfReportButton>
  );
}
