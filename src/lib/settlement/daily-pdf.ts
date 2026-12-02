/**
 * Settlement internal daily performance PDF, laid out like the team's "SLA Report Settlement"
 * sheet: hits per shift, average processing time, and the financial summary.
 *
 * From the uploads: deposit / withdrawal hits and IDR amounts (successful CRM rows by
 * completion time), refund hits (MT5 CRM-SR deals) and average request → completion time.
 * Not in any upload, so typed in the button form: opening bank balance, adjustment / bank
 * charges, reconciliation difference and errors per shift, and notes.
 * Closing = opening + total deposit − total withdrawal − adjustment / bank charges.
 */
import { createReportPdf } from '@/lib/report-pdf';
import { addDays } from '@/lib/monthly-report/periods';
import { loadCrm, loadMt5Deals } from './store';
import type { CrmTransaction, Mt5Deal } from './types';

const HOUR_MS = 3_600_000;
const WIB_OFFSET_MS = 7 * HOUR_MS;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Sheet labels (shifts overlap by an hour). Rows are assigned by start hour: S1 06–14, S2 14–22, S3 22–06 next day. */
export const SHIFTS = [
  { key: 's1', label: 'SHIFT 1', hours: '06.00 - 15.00', startHour: 6 },
  { key: 's2', label: 'SHIFT 2', hours: '14.00 - 23.00', startHour: 14 },
  { key: 's3', label: 'SHIFT 3', hours: '22.00 - 07.00', startHour: 22 },
] as const;
export type ShiftKey = typeof SHIFTS[number]['key'];
type PerShift = Record<ShiftKey, number>;

export interface SettlementDailyManual {
  openingBalance: number | null;
  adjustment: PerShift;
  reconDifference: PerShift;
  errors: PerShift;
  withdrawalNote: string;
  notes: string;
  preparedBy: string;
  approvedBy: string;
}

export interface SettlementDailyData {
  date: string;
  window: { start: string; end: string };
  deposit: { hits: PerShift; idr: PerShift; usd: PerShift };
  withdrawal: { hits: PerShift; idr: PerShift; usd: PerShift };
  refund: { hits: PerShift };
  /** Average request → completion, seconds, successful rows completed in the window. */
  avgSeconds: { deposit: number | null; withdrawal: number | null };
}

const zero = (): PerShift => ({ s1: 0, s2: 0, s3: 0 });
const sum = (values: PerShift) => values.s1 + values.s2 + values.s3;
export const isIsoDate = (value: string | null | undefined): value is string => !!value && DATE_RE.test(value) && !Number.isNaN(Date.parse(value));

/** The report day runs 06:00 WIB on `date` to 06:00 WIB the next day. */
export function dailyWindow(date: string): { start: string; end: string } {
  const start = Date.parse(`${date}T06:00:00.000Z`) - WIB_OFFSET_MS;
  return { start: new Date(start).toISOString(), end: new Date(start + 24 * HOUR_MS).toISOString() };
}

/** Shift for an instant inside the window, or null outside it. */
export function shiftOf(iso: string | null, window: { start: string; end: string }): ShiftKey | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!(ms >= Date.parse(window.start) && ms < Date.parse(window.end))) return null;
  const hour = new Date(ms + WIB_OFFSET_MS).getUTCHours();
  if (hour >= 6 && hour < 14) return 's1';
  if (hour >= 14 && hour < 22) return 's2';
  return 's3';
}

export function buildSettlementDaily(date: string, deposits: CrmTransaction[], withdrawals: CrmTransaction[], refunds: Mt5Deal[]): SettlementDailyData {
  const window = dailyWindow(date);
  const side = (rows: CrmTransaction[]) => {
    const out = { hits: zero(), idr: zero(), usd: zero() };
    let seconds = 0;
    let timed = 0;
    for (const tx of rows) {
      if (tx.status !== 'Successful') continue;
      const shift = shiftOf(tx.completedAt, window);
      if (!shift) continue;
      out.hits[shift] += 1;
      if (tx.amountUsd !== null && tx.rate !== null) {
        if (tx.rate === 1) out.usd[shift] += tx.amountUsd;
        else out.idr[shift] += tx.amountUsd * tx.rate;
      }
      const elapsed = (Date.parse(tx.completedAt as string) - Date.parse(tx.requestedAt)) / 1000;
      if (Number.isFinite(elapsed) && elapsed >= 0) { seconds += elapsed; timed += 1; }
    }
    for (const key of Object.keys(out.idr) as ShiftKey[]) { out.idr[key] = Math.round(out.idr[key] * 100) / 100; out.usd[key] = Math.round(out.usd[key] * 100) / 100; }
    return { out, avg: timed ? seconds / timed : null };
  };
  const dep = side(deposits);
  const wd = side(withdrawals);
  const refundHits = zero();
  for (const deal of refunds) {
    const shift = shiftOf(deal.occurredAt, window);
    if (shift) refundHits[shift] += 1;
  }
  return { date, window, deposit: dep.out, withdrawal: wd.out, refund: { hits: refundHits }, avgSeconds: { deposit: dep.avg, withdrawal: wd.avg } };
}

export async function loadSettlementDaily(date: string): Promise<SettlementDailyData> {
  const window = dailyWindow(date);
  // Requests can start a day or more before completion; load a wider request span, then filter by completion.
  const from = new Date(Date.parse(window.start) - 7 * 24 * HOUR_MS).toISOString();
  const [deposits, withdrawals, refunds] = await Promise.all([
    loadCrm('deposit', from, window.end),
    loadCrm('withdrawal', from, window.end),
    loadMt5Deals(window.start, window.end, ['SR']),
  ]);
  return buildSettlementDaily(date, deposits, withdrawals, refunds);
}

const money = (value: number | null) => (value === null ? '–' : value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const count = (value: number) => value.toLocaleString('en-US');
export function hms(seconds: number | null): string {
  if (seconds === null) return 'No data';
  const total = Math.round(seconds);
  return [Math.floor(total / 3600), Math.floor((total % 3600) / 60), total % 60].map(part => String(part).padStart(2, '0')).join(':');
}
const shortDate = (date: string) => `${Number(date.slice(8, 10))} ${MONTHS[Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}`;

export function closingBalance(data: SettlementDailyData, manual: SettlementDailyManual): number | null {
  if (manual.openingBalance === null) return null;
  return Math.round((manual.openingBalance + sum(data.deposit.idr) - sum(data.withdrawal.idr) - sum(manual.adjustment)) * 100) / 100;
}

export function settlementDailyPdfFileName(date: string): string {
  return `SLA-Report-Settlement-${date}.pdf`;
}

/** Parses the form body. Blank numbers are 0 for per-shift fields and null for the opening balance. */
export function parseManual(body: Record<string, unknown> | null): SettlementDailyManual {
  const get = (key: string) => body?.[key];
  const number = (key: string): number | null => {
    const value = get(key);
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    const raw = String(value ?? '').replace(/,/g, '').trim();
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : null;
  };
  const perShift = (prefix: string): PerShift => ({ s1: number(`${prefix}_s1`) ?? 0, s2: number(`${prefix}_s2`) ?? 0, s3: number(`${prefix}_s3`) ?? 0 });
  const text = (key: string, max: number) => String(get(key) ?? '').trim().slice(0, max);
  return {
    openingBalance: number('opening'),
    adjustment: perShift('adj'),
    reconDifference: perShift('recon'),
    errors: perShift('err'),
    withdrawalNote: text('wdNote', 120),
    notes: text('notes', 600),
    preparedBy: text('preparedBy', 80),
    approvedBy: text('approvedBy', 80),
  };
}

export async function renderSettlementDailyPdf(data: SettlementDailyData, manual: SettlementDailyManual, generatedAt = new Date()): Promise<Buffer> {
  const pdf = await createReportPdf({
    title: 'Settlement · Internal Daily Performance',
    subtitle: `Date: ${shortDate(data.date)} · Shift 1, 2 and 3 (06:00 ${shortDate(data.date)} – 06:00 ${shortDate(addDays(data.date, 1))} WIB)`,
    generatedAt,
  });
  const row = (label: string, values: PerShift, fmt: (value: number) => string) => [label, fmt(values.s1), fmt(values.s2), fmt(values.s3), fmt(sum(values))];
  const numberAlign: Array<'left' | 'right'> = ['left', 'right', 'right', 'right', 'right'];

  pdf.h2('Shift Performance');
  pdf.table([
    ['KPI', ...SHIFTS.map(shift => `${shift.label}\n${shift.hours}`), 'DAILY TOTAL'],
    row('DEPOSIT (HIT)', data.deposit.hits, count),
    row('WITHDRAWAL (HIT)', data.withdrawal.hits, count),
    row('REFUND (HIT)', data.refund.hits, count),
    row('ERROR', manual.errors, count),
  ], [28, 18, 18, 18, 18], { align: numberAlign });

  pdf.h2('Time Processing');
  pdf.table([
    ['Item', 'Average (HH:MM:SS)'],
    ['DEPOSIT (MINUTES)', hms(data.avgSeconds.deposit)],
    ['WITHDRAWAL (MINUTES)', hms(data.avgSeconds.withdrawal)],
  ], [50, 50], { align: ['left', 'right'] });

  pdf.h2('Financial Summary (IDR)');
  const closing = closingBalance(data, manual);
  pdf.table([
    ['Item', ...SHIFTS.map(shift => shift.label), 'DAILY TOTAL'],
    ['OPENING BANK BALANCE', '', '', '', manual.openingBalance === null ? 'Not entered' : money(manual.openingBalance)],
    row('TOTAL DEPOSIT', data.deposit.idr, money),
    [...row('TOTAL WITHDRAWAL', data.withdrawal.idr, money).slice(0, 4), `${money(sum(data.withdrawal.idr))}${manual.withdrawalNote ? `\n${manual.withdrawalNote}` : ''}`],
    row('ADJUSTMENT / BANK CHARGES', manual.adjustment, money),
    row('RECONCILIATION DIFFERENCE', manual.reconDifference, money),
    ['CLOSING BANK BALANCE', '', '', '', closing === null ? 'Needs opening balance' : money(closing)],
  ], [28, 18, 18, 18, 18], { align: numberAlign, emphasis: [1, 6] });
  const usdDeposit = sum(data.deposit.usd);
  const usdWithdrawal = sum(data.withdrawal.usd);
  if (usdDeposit || usdWithdrawal) pdf.note(`USD accounts (not in the IDR totals): deposit $${money(usdDeposit)}, withdrawal $${money(usdWithdrawal)}.`);
  pdf.note('Reconciliation difference: Mutation/CRM including bank charges, invalid transfer, third-party apps, different account / different bank.');
  pdf.note('Closing bank balance = opening + total deposit − total withdrawal − adjustment / bank charges.');
  if (manual.notes) { pdf.h2('Notes'); pdf.paragraph(manual.notes); }

  pdf.signatures([`PREPARED BY${manual.preparedBy ? `: ${manual.preparedBy}` : ' :'}`, `APPROVED BY${manual.approvedBy ? `: ${manual.approvedBy}` : ' :'}`]);
  pdf.note('Hits and amounts: successful CRM deposits / withdrawals by completion time (WIB). Shifts overlap by an hour on the sheet; a row is counted in the shift that starts at or before its hour (06–14 Shift 1, 14–22 Shift 2, 22–06 Shift 3). Refund hits are MT5 CRM-SR deals. Opening balance, adjustments, reconciliation difference and errors are entered by the preparer.');
  return pdf.finish();
}
