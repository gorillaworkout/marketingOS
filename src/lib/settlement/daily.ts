/**
 * Settlement internal daily performance report: pure rules shared by the page, PDF and Excel
 * export (no database or pdfkit imports, so client components can use it).
 *
 * Definitions were checked against the team's "SLA Report Settlement Dec 2026" sheets:
 *  - hits: every CRM request (any status) by request time; shifts change at 06:00, 15:00, 23:00 WIB
 *  - deposit time: average request → completion of successful deposits requested in the report day
 *  - withdrawal time: same, only requests completed on the day they were made (the overnight queue is left out)
 *  - refunds, errors and every bank figure come from the bank side and are entered by the team
 *  - closing = opening + total deposit − total withdrawal − adjustment / bank charges
 */
import type { CrmTransaction } from './types';

const HOUR_MS = 3_600_000;
const WIB_OFFSET_MS = 7 * HOUR_MS;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Sheet labels overlap by an hour; a request belongs to the shift that is ending (14:30 → Shift 1). */
export const SHIFTS = [
  { key: 's1', label: 'SHIFT 1', hours: '06.00 - 15.00' },
  { key: 's2', label: 'SHIFT 2', hours: '14.00 - 23.00' },
  { key: 's3', label: 'SHIFT 3', hours: '22.00 - 07.00' },
] as const;
export type ShiftKey = typeof SHIFTS[number]['key'];
export type PerShift = Record<ShiftKey, number>;

export interface SettlementDailyManual {
  openingBalance: number | null;
  /** Bank mutation totals; null = not entered, the CRM amounts are used instead. */
  bankDeposit: PerShift | null;
  bankWithdrawal: PerShift | null;
  adjustment: PerShift;
  reconDifference: PerShift;
  refunds: PerShift;
  errors: PerShift;
  depositNote: string;
  withdrawalNote: string;
  timeNote: string;
  notes: string;
  preparedBy: string;
  approvedBy: string;
}

export interface SettlementDailyData {
  date: string;
  window: { start: string; end: string };
  deposit: { hits: PerShift; idr: PerShift; usd: PerShift };
  withdrawal: { hits: PerShift; idr: PerShift; usd: PerShift };
  /** Average request → completion in seconds. */
  avgSeconds: { deposit: number | null; withdrawal: number | null };
  /** How many transactions each average is over, so several days can be averaged together. */
  timed: { deposit: number; withdrawal: number };
  /** False when no uploaded CRM file reaches this day: its zeros mean "No data". */
  hasCrm: { deposit: boolean; withdrawal: boolean };
  /** Last day covered by each CRM upload; that day itself may be incomplete. */
  crmThrough: CrmThrough;
}
export interface CrmThrough { deposit: string | null; withdrawal: string | null }

/** Numeric form fields (per shift unless noted) and text fields with their length limits. */
export const SHIFT_FIELDS = {
  bdep: 'Total deposit', bwd: 'Total withdrawal', adj: 'Adjustment / bank charges',
  recon: 'Reconciliation difference', ref: 'Refund (hit)', err: 'Error',
} as const;
export type ShiftField = keyof typeof SHIFT_FIELDS;
export const TEXT_FIELDS = { depNote: 200, wdNote: 200, timeNote: 300, notes: 600, preparedBy: 80, approvedBy: 80 } as const;
const COUNT_FIELDS: readonly ShiftField[] = ['ref', 'err'];

const zero = (): PerShift => ({ s1: 0, s2: 0, s3: 0 });
export const sumShifts = (values: PerShift) => values.s1 + values.s2 + values.s3;
const cents = (value: number) => Math.round(value * 100) / 100;
export const isIsoDate = (value: unknown): value is string => typeof value === 'string' && DATE_RE.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().startsWith(value);

/** The report day runs 06:00 WIB on `date` to 06:00 WIB the next day. */
export function dailyWindow(date: string): { start: string; end: string } {
  const start = Date.parse(`${date}T06:00:00.000Z`) - WIB_OFFSET_MS;
  return { start: new Date(start).toISOString(), end: new Date(start + 24 * HOUR_MS).toISOString() };
}

/** Shift for an instant inside the window, or null outside it. */
export function shiftOf(iso: string | null, window: { start: string; end: string }): ShiftKey | null {
  if (!iso) return null;
  const elapsed = Date.parse(iso) - Date.parse(window.start);
  if (!(elapsed >= 0 && elapsed < 24 * HOUR_MS)) return null;
  if (elapsed < 9 * HOUR_MS) return 's1';
  return elapsed < 17 * HOUR_MS ? 's2' : 's3';
}

const wibDay = (iso: string) => new Date(Date.parse(iso) + WIB_OFFSET_MS).toISOString().slice(0, 10);

export function buildSettlementDaily(date: string, deposits: CrmTransaction[], withdrawals: CrmTransaction[], crmThrough: CrmThrough = { deposit: null, withdrawal: null }): SettlementDailyData {
  const window = dailyWindow(date);
  const side = (rows: CrmTransaction[], sameDayOnly: boolean) => {
    const out = { hits: zero(), idr: zero(), usd: zero() };
    let seconds = 0;
    let timed = 0;
    for (const tx of rows) {
      const requested = shiftOf(tx.requestedAt, window);
      if (requested) out.hits[requested] += 1;
      if (tx.status !== 'Successful' || !tx.completedAt) continue;
      const completed = shiftOf(tx.completedAt, window);
      if (completed && tx.amountUsd !== null && tx.rate !== null) {
        if (tx.rate === 1) out.usd[completed] += tx.amountUsd;
        else out.idr[completed] += tx.amountUsd * tx.rate;
      }
      // Timed by request, so deposits left over from the weekend do not slow down Monday.
      if (!requested || (sameDayOnly && wibDay(tx.requestedAt) !== wibDay(tx.completedAt))) continue;
      const elapsed = (Date.parse(tx.completedAt) - Date.parse(tx.requestedAt)) / 1000;
      if (Number.isFinite(elapsed) && elapsed >= 0) { seconds += elapsed; timed += 1; }
    }
    for (const { key } of SHIFTS) { out.idr[key] = cents(out.idr[key]); out.usd[key] = cents(out.usd[key]); }
    return { out, avg: timed ? seconds / timed : null, timed };
  };
  const dep = side(deposits, false);
  const wd = side(withdrawals, true);
  const covered = (through: string | null, hits: PerShift) => sumShifts(hits) > 0 || (through !== null && date <= through);
  return {
    date, window, deposit: dep.out, withdrawal: wd.out, avgSeconds: { deposit: dep.avg, withdrawal: wd.avg }, timed: { deposit: dep.timed, withdrawal: wd.timed }, crmThrough,
    hasCrm: { deposit: covered(crmThrough.deposit, dep.out.hits), withdrawal: covered(crmThrough.withdrawal, wd.out.hits) },
  };
}

/**
 * Typed amount → number; null when blank, NaN when unreadable. Accepts 1,234,567,890.12,
 * 1.234.567.890,12, "Rp20,000,500.00" and plain digits. A lone "1.234" or "1,234" is a thousand.
 */
export function parseAmount(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  const raw = String(value ?? '').replace(/^\s*-?\s*(rp|idr)\.?/i, match => (match.includes('-') ? '-' : '')).replace(/\s/g, '');
  if (!raw) return null;
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(raw)) return Number(raw.replace(/,/g, ''));
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(raw)) return Number(raw.replace(/\./g, '').replace(',', '.'));
  if (/^-?\d+([.,]\d{1,2})?$/.test(raw)) return Number(raw.replace(',', '.'));
  return NaN;
}

type Fields = Record<string, unknown> | null;

/** Keeps only known, non-blank form fields as text (what is saved), or names the first invalid one. */
export function cleanFields(body: Fields): { fields: Record<string, string>; error: string | null } {
  const fields: Record<string, string> = {};
  const numeric = (key: string, label: string, isCount: boolean): string | null => {
    const parsed = parseAmount(body?.[key]);
    if (parsed === null) return null;
    if (Number.isNaN(parsed) || Math.abs(parsed) > 1e15) return `${label} is not a valid number`;
    if (isCount && (parsed < 0 || !Number.isInteger(parsed))) return `${label} must be a whole number, 0 or more`;
    fields[key] = String(parsed);
    return null;
  };
  let error = numeric('opening', 'Opening bank balance', false);
  for (const [prefix, label] of Object.entries(SHIFT_FIELDS) as Array<[ShiftField, string]>) {
    SHIFTS.forEach((shift, index) => { error = error ?? numeric(`${prefix}_${shift.key}`, `${label}, shift ${index + 1}`, COUNT_FIELDS.includes(prefix)); });
  }
  for (const [key, max] of Object.entries(TEXT_FIELDS)) {
    const text = String(body?.[key] ?? '').trim().slice(0, max);
    if (text) fields[key] = text;
  }
  return { fields, error };
}

/** Form fields → report inputs. Blank per-shift numbers are 0; bank totals stay null when all three are blank. */
export function parseManual(body: Fields): SettlementDailyManual {
  const { fields } = cleanFields(body);
  const number = (key: string) => (fields[key] === undefined ? null : Number(fields[key]));
  const perShift = (prefix: ShiftField): PerShift => ({ s1: number(`${prefix}_s1`) ?? 0, s2: number(`${prefix}_s2`) ?? 0, s3: number(`${prefix}_s3`) ?? 0 });
  const optional = (prefix: ShiftField) => (SHIFTS.some(shift => fields[`${prefix}_${shift.key}`] !== undefined) ? perShift(prefix) : null);
  const text = (key: keyof typeof TEXT_FIELDS) => fields[key] ?? '';
  return {
    openingBalance: number('opening'),
    bankDeposit: optional('bdep'),
    bankWithdrawal: optional('bwd'),
    adjustment: perShift('adj'),
    reconDifference: perShift('recon'),
    refunds: perShift('ref'),
    errors: perShift('err'),
    depositNote: text('depNote'),
    withdrawalNote: text('wdNote'),
    timeNote: text('timeNote'),
    notes: text('notes'),
    preparedBy: text('preparedBy'),
    approvedBy: text('approvedBy'),
  };
}

/** Entered bank totals, else the CRM amounts, else null when that day has no CRM data either. */
export const totalDeposit = (data: SettlementDailyData, manual: SettlementDailyManual): PerShift | null => manual.bankDeposit ?? (data.hasCrm.deposit ? data.deposit.idr : null);
export const totalWithdrawal = (data: SettlementDailyData, manual: SettlementDailyManual): PerShift | null => manual.bankWithdrawal ?? (data.hasCrm.withdrawal ? data.withdrawal.idr : null);

export function closingBalance(data: SettlementDailyData, manual: SettlementDailyManual): number | null {
  const deposit = totalDeposit(data, manual);
  const withdrawal = totalWithdrawal(data, manual);
  if (manual.openingBalance === null || !deposit || !withdrawal) return null;
  return cents(manual.openingBalance + sumShifts(deposit) - sumShifts(withdrawal) - sumShifts(manual.adjustment));
}

export function hms(seconds: number | null): string {
  if (seconds === null) return 'No data';
  const total = Math.round(seconds);
  return [Math.floor(total / 3600), Math.floor((total % 3600) / 60), total % 60].map(part => String(part).padStart(2, '0')).join(':');
}

export const RECON_NOTE = 'Mutation/CRM including bank charges, invalid transfer, third-party apps, different account / different bank.';
