/**
 * Export periods for the Daily report tabs (Onboarding and Settlement). Pure, so the page can show
 * the same range the server exports. A week runs Monday to Sunday; week and month stop at today.
 */
import { addDays, weekdayOf } from '@/lib/monthly-report/periods';

export const EXPORT_PERIODS = ['day', 'week', 'month'] as const;
export type ExportPeriod = typeof EXPORT_PERIODS[number];
export const EXPORT_PERIOD_LABELS: Record<ExportPeriod, string> = { day: 'Daily', week: 'Weekly', month: 'Monthly' };
export const EXPORT_FORMATS = ['pdf', 'xlsx'] as const;
export type ExportFormat = typeof EXPORT_FORMATS[number];

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const short = (date: string) => `${Number(date.slice(8, 10))} ${MONTHS[Number(date.slice(5, 7)) - 1].slice(0, 3)} ${date.slice(0, 4)}`;

export const isExportPeriod = (value: unknown): value is ExportPeriod => EXPORT_PERIODS.includes(value as ExportPeriod);
export const isExportFormat = (value: unknown): value is ExportFormat => EXPORT_FORMATS.includes(value as ExportFormat);

export interface ExportRange { period: ExportPeriod; from: string; to: string; /** Full week or month, before it was cut at today. */ end: string; label: string; fileKey: string }

/** The day, week or month that contains `date`. Null when `date` is after `today`. */
export function exportRange(period: ExportPeriod, date: string, today: string): ExportRange | null {
  if (date > today) return null;
  if (period === 'day') return { period, from: date, to: date, end: date, label: short(date), fileKey: date };
  if (period === 'week') {
    const from = addDays(date, 1 - weekdayOf(date));
    const end = addDays(from, 6);
    const to = end < today ? end : today;
    return { period, from, to, end, label: `Week ${short(from)} – ${short(end)}`, fileKey: `week-${from}` };
  }
  const month = date.slice(0, 7);
  const from = `${month}-01`;
  let end = from;
  while (addDays(end, 1).startsWith(month)) end = addDays(end, 1);
  const to = end < today ? end : today;
  return { period, from, to, end, label: `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`, fileKey: month };
}

export function datesBetween(from: string, to: string): string[] {
  const dates: string[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) dates.push(date);
  return dates;
}

/** "Up to 17 Dec 2026" when the period is cut at today, else empty. */
export const rangeCutNote = (range: ExportRange) => (range.to < range.end ? `Up to ${short(range.to)} (today); later days are not in yet.` : '');

export const EXPORT_CONTENT_TYPES: Record<ExportFormat, string> = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};
