'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Button, DataTableFrame, FilterGroup, FormField, LoadingState, PageHeader, PageStack, Panel, SectionHeader, TextArea, TextInput, Toolbar } from '@/components/ui/dashboard';
import { formatAmount, formatDateTimeWib, formatInteger } from '@/components/monthly-report/brand';
import { PdfReportButton } from '@/components/report-pdf/PdfReportButton';
import { addDays, formatDayLabel } from '@/lib/monthly-report/periods';
import {
  RECON_NOTE, SHIFTS, TEXT_FIELDS, cleanFields, closingBalance, hms, isIsoDate, parseManual, sumShifts, totalDeposit, totalWithdrawal,
  type PerShift, type SettlementDailyData, type ShiftField,
} from '@/lib/settlement/daily';
import { SettlementNav } from './SettlementNav';
import { useSettlementPermissions } from './SettlementContext';
import { todayWib } from './report/labels';

type Fields = Record<string, string>;
interface DailyResponse {
  data: SettlementDailyData;
  saved: { fields: Fields; updatedByName: string | null; updatedAt: string } | null;
  previous: { date: string; closing: number } | null;
}

const cellClass = 'px-4 py-2.5 text-right tabular-nums';
const labelClass = 'px-4 py-2.5 text-left font-medium text-[var(--mos-text-secondary)]';
/** Saved plain numbers are shown grouped so long bank figures stay readable. */
const grouped = (fields: Fields): Fields => Object.fromEntries(Object.entries(fields).map(([key, value]) => [
  key, key in TEXT_FIELDS || !/^-?\d+(\.\d+)?$/.test(value) ? value : Number(value).toLocaleString('en-US', { maximumFractionDigits: 2 }),
]));

/** SLA Report Settlement for one day: CRM figures from the uploads, bank figures typed here and saved per date. */
export function SettlementDaily() {
  const { canUpload } = useSettlementPermissions();
  const [date, setDate] = useState(() => addDays(todayWib(), -1));
  const [loaded, setLoaded] = useState<DailyResponse | null>(null);
  const [fields, setFields] = useState<Fields>({});
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/settlement-report/daily?date=${date}`, { signal: controller.signal })
      .then(async response => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || 'Could not load the daily report');
        if (controller.signal.aborted) return;
        setLoaded(body);
        setFields(grouped(body.saved?.fields ?? {}));
        setDirty(false);
      })
      .catch(error => { if (!controller.signal.aborted) setMessage({ tone: 'error', text: error instanceof Error ? error.message : 'Could not load the daily report' }); });
    return () => controller.abort();
  }, [date]);

  const changeDate = (next: string) => {
    if (!isIsoDate(next) || next === date) return;
    if (dirty && !window.confirm('The figures you typed are not saved. Change the date anyway?')) return;
    setMessage(null);
    setLoaded(null);
    setFields({});
    setDirty(false);
    setDate(next);
  };
  const set = (key: string, value: string) => { setFields(current => ({ ...current, [key]: value })); setDirty(true); setMessage(null); };

  const manual = useMemo(() => parseManual(fields), [fields]);
  const invalid = useMemo(() => cleanFields(fields).error, [fields]);

  const save = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch('/api/settlement-report/daily', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ date, ...fields }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || 'Could not save');
      setLoaded(current => (current ? { ...current, saved: body.saved } : current));
      setFields(grouped(body.saved.fields));
      setDirty(false);
      setMessage({ tone: 'ok', text: 'Saved. The PDF and Excel use these figures.' });
    } catch (error) {
      setMessage({ tone: 'error', text: error instanceof Error ? error.message : 'Could not save' });
    } finally {
      setBusy(false);
    }
  };

  const data = loaded?.data;
  const month = date.slice(0, 7);
  const input = (key: string, label: string, placeholder = '0') => (
    <TextInput aria-label={label} inputMode="decimal" disabled={!canUpload} placeholder={placeholder} value={fields[key] ?? ''} onChange={e => set(key, e.target.value)} className="min-w-32 text-right tabular-nums" />
  );
  const readRow = (label: string, values: PerShift | null, format: (value: number) => string) => (
    <tr className="border-t border-[var(--mos-border-subtle)]">
      <th scope="row" className={labelClass}>{label}</th>
      {SHIFTS.map(shift => <td key={shift.key} className={cellClass}>{values ? format(values[shift.key]) : '—'}</td>)}
      <td className={`${cellClass} font-semibold`}>{values ? format(sumShifts(values)) : 'No data'}</td>
    </tr>
  );
  const inputRow = (label: string, prefix: ShiftField, total: string, crm?: PerShift | null, hint?: ReactNode) => (
    <tr className="border-t border-[var(--mos-border-subtle)] align-top">
      <th scope="row" className={labelClass}>{label}{hint && <span className="mt-0.5 block text-xs font-normal text-[var(--mos-text-faint)]">{hint}</span>}</th>
      {SHIFTS.map((shift, index) => (
        <td key={shift.key} className="px-2 py-2 text-right">
          {input(`${prefix}_${shift.key}`, `${label}, shift ${index + 1}`)}
          {crm !== undefined && <span className="mt-1 block pr-1 text-xs tabular-nums text-[var(--mos-text-faint)]">CRM {crm ? formatAmount(crm[shift.key]) : 'no data'}</span>}
        </td>
      ))}
      <td className={`${cellClass} font-semibold`}>{total}{crm && <span className="mt-2 block text-xs font-normal text-[var(--mos-text-faint)]">CRM {formatAmount(sumShifts(crm))}</span>}</td>
    </tr>
  );
  const head = (first: string) => (
    <thead className="text-xs text-[var(--mos-text-muted)]"><tr>
      <th scope="col" className="px-4 py-3 text-left font-medium">{first}</th>
      {SHIFTS.map((shift, index) => <th key={shift.key} scope="col" className="px-4 py-3 text-right font-medium">Shift {index + 1}<span className="block font-normal text-[var(--mos-text-faint)]">{shift.hours}</span></th>)}
      <th scope="col" className="px-4 py-3 text-right font-medium">Daily total</th>
    </tr></thead>
  );
  const incomplete = data && (['deposit', 'withdrawal'] as const).filter(side => !data.crmThrough[side] || date >= (data.crmThrough[side] as string));
  const deposit = data ? totalDeposit(data, manual) : null;
  const withdrawal = data ? totalWithdrawal(data, manual) : null;
  const closing = data ? closingBalance(data, manual) : null;

  return (
    <PageStack>
      <PageHeader
        eyebrow="Reports"
        title="Settlement Report"
        description="SLA report per day: hits per shift, processing time and the bank balance. A report day runs 06:00 to 06:00 WIB."
        actions={(
          <>
            <PdfReportButton label="Daily PDF" size="sm" title="SLA Report Settlement (PDF)" href={isIsoDate(date) && !invalid ? '/api/settlement-report/daily-pdf' : null} body={{ date, ...fields }}>
              <p className="text-xs leading-5 text-[var(--mos-text-muted)]">{formatDayLabel(date)}, with the figures on this page.{dirty ? ' Some of them are not saved yet.' : ''}</p>
            </PdfReportButton>
            <a className="inline-flex h-8 cursor-pointer items-center rounded-[var(--mos-radius-control)] border border-[var(--mos-border)] bg-[var(--mos-panel)] px-3 text-xs font-medium text-[var(--mos-text)] transition duration-150 hover:border-[var(--mos-border-strong)] hover:bg-white/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--mos-accent-ring)]" href={`/api/settlement-report/daily-xlsx?month=${month}`}>Excel for {month}</a>
          </>
        )}
      />
      <SettlementNav />
      <Toolbar>
        <FilterGroup>
          <Button size="sm" onClick={() => changeDate(addDays(date, -1))} aria-label="Previous day">‹</Button>
          <span className="w-44"><TextInput type="date" aria-label="Report date" value={date} max={todayWib()} onChange={e => changeDate(e.target.value)} /></span>
          <Button size="sm" onClick={() => changeDate(addDays(date, 1))} disabled={date >= todayWib()} aria-label="Next day">›</Button>
        </FilterGroup>
        {canUpload && (
          <div className="flex flex-wrap items-center gap-3">
            <span role="status" className={`text-xs ${message?.tone === 'error' || invalid ? 'text-red-300' : message ? 'text-emerald-200' : 'text-[var(--mos-text-muted)]'}`}>
              {invalid ?? message?.text ?? (dirty ? 'Not saved yet' : loaded?.saved ? `Saved by ${loaded.saved.updatedByName ?? 'unknown'}, ${formatDateTimeWib(loaded.saved.updatedAt)}` : 'No bank figures saved for this day')}
            </span>
            <Button variant="primary" onClick={() => void save()} disabled={busy || !dirty || !!invalid || !loaded}>{busy ? 'Saving…' : 'Save figures'}</Button>
          </div>
        )}
      </Toolbar>
      {!data && (message?.tone === 'error' ? <Panel><p className="text-sm text-red-300">{message.text}</p></Panel> : <LoadingState label="Loading the daily report" />)}
      {data && (
        <>
          {incomplete && incomplete.length > 0 && (
            <p className="text-sm text-amber-200">This day may be incomplete: the uploaded CRM {incomplete.map(side => `${side} file runs through ${data.crmThrough[side] ? formatDayLabel(data.crmThrough[side] as string) : 'no date yet'}`).join(', ')}. Upload a newer file in Data sources.</p>
          )}
          <DataTableFrame title="Shift performance" description="Deposit and withdrawal hits are every CRM request by request time. The hour where two shifts overlap counts for the earlier shift.">
            <table className="w-full min-w-[760px] text-sm">
              {head('KPI')}
              <tbody>
                {readRow('Deposit (hit)', data.hasCrm.deposit ? data.deposit.hits : null, formatInteger)}
                {readRow('Withdrawal (hit)', data.hasCrm.withdrawal ? data.withdrawal.hits : null, formatInteger)}
                {inputRow('Refund (hit)', 'ref', formatInteger(sumShifts(manual.refunds)))}
                {inputRow('Error', 'err', formatInteger(sumShifts(manual.errors)))}
              </tbody>
            </table>
          </DataTableFrame>
          <DataTableFrame title="Time processing" description="Average time from request to completion. Withdrawals requested on an earlier day are left out.">
            <table className="w-full text-sm">
              <tbody>
                {([['Deposit', data.avgSeconds.deposit], ['Withdrawal', data.avgSeconds.withdrawal]] as const).map(([label, seconds]) => (
                  <tr key={label} className="border-t border-[var(--mos-border-subtle)]"><th scope="row" className={labelClass}>{label} (hh:mm:ss)</th><td className={`${cellClass} font-semibold`}>{hms(seconds)}</td></tr>
                ))}
              </tbody>
            </table>
            <div className="border-t border-[var(--mos-border-subtle)] p-4">
              <FormField label="Processing note" hint="Printed under the times"><TextInput disabled={!canUpload} maxLength={TEXT_FIELDS.timeNote} value={fields.timeNote ?? ''} placeholder="Internet and bank system down" onChange={e => set('timeNote', e.target.value)} /></FormField>
            </div>
          </DataTableFrame>
          <DataTableFrame title="Financial summary (IDR)" description="Enter the bank mutation totals per shift. Until you do, the successful CRM amounts are used, which leave out clearing, KBI and other bank transfers.">
            <table className="w-full min-w-[900px] text-sm">
              {head('Item')}
              <tbody>
                <tr className="border-t border-[var(--mos-border-subtle)]">
                  <th scope="row" className={labelClass}>Opening bank balance</th>
                  <td colSpan={3} className="px-4 py-2 text-right text-xs text-[var(--mos-text-muted)]">
                    {loaded.previous && <>Closing of {formatDayLabel(loaded.previous.date)}: <span className="tabular-nums">{formatAmount(loaded.previous.closing)}</span>{canUpload && <Button size="sm" variant="ghost" className="ml-2" onClick={() => set('opening', formatAmount(loaded.previous!.closing))}>Use this</Button>}</>}
                  </td>
                  <td className="px-2 py-2">{input('opening', 'Opening bank balance', 'Not entered')}</td>
                </tr>
                {inputRow('Total deposit', 'bdep', deposit ? formatAmount(sumShifts(deposit)) : 'No data', data.hasCrm.deposit ? data.deposit.idr : null, 'Bank mutation in')}
                {inputRow('Total withdrawal', 'bwd', withdrawal ? formatAmount(sumShifts(withdrawal)) : 'No data', data.hasCrm.withdrawal ? data.withdrawal.idr : null, 'Bank mutation out')}
                {inputRow('Adjustment / bank charges', 'adj', formatAmount(sumShifts(manual.adjustment)))}
                {inputRow('Reconciliation difference', 'recon', formatAmount(sumShifts(manual.reconDifference)))}
                <tr className="border-t border-[var(--mos-border)] bg-white/[0.03]">
                  <th scope="row" className={`${labelClass} text-[var(--mos-text)]`}>Closing bank balance</th>
                  <td colSpan={4} className={`${cellClass} text-base font-semibold text-[var(--mos-text)]`}>{closing === null ? 'Needs the opening balance and totals' : formatAmount(closing)}</td>
                </tr>
              </tbody>
            </table>
            <p className="border-t border-[var(--mos-border-subtle)] px-4 py-3 text-xs leading-5 text-[var(--mos-text-muted)]">Closing = opening + deposit − withdrawal − adjustment / bank charges. Reconciliation difference: {RECON_NOTE}</p>
          </DataTableFrame>
          <Panel>
            <SectionHeader title="Notes and sign-off" />
            <div className="mt-4 grid gap-4 md:grid-cols-2">
              <FormField label="Deposit note"><TextInput disabled={!canUpload} maxLength={TEXT_FIELDS.depNote} value={fields.depNote ?? ''} placeholder="incl. dana kliring IDR 2 bio" onChange={e => set('depNote', e.target.value)} /></FormField>
              <FormField label="Withdrawal note"><TextInput disabled={!canUpload} maxLength={TEXT_FIELDS.wdNote} value={fields.wdNote ?? ''} placeholder="incl. KBI Depo 2.5 bio" onChange={e => set('wdNote', e.target.value)} /></FormField>
              <FormField label="Prepared by"><TextInput disabled={!canUpload} maxLength={TEXT_FIELDS.preparedBy} value={fields.preparedBy ?? ''} onChange={e => set('preparedBy', e.target.value)} /></FormField>
              <FormField label="Approved by"><TextInput disabled={!canUpload} maxLength={TEXT_FIELDS.approvedBy} value={fields.approvedBy ?? ''} onChange={e => set('approvedBy', e.target.value)} /></FormField>
              <FormField label="Notes" className="md:col-span-2"><TextArea disabled={!canUpload} rows={2} className="min-h-0" maxLength={TEXT_FIELDS.notes} value={fields.notes ?? ''} onChange={e => set('notes', e.target.value)} /></FormField>
            </div>
          </Panel>
        </>
      )}
    </PageStack>
  );
}
