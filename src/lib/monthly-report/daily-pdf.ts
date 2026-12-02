/**
 * Daily Onboarding Report PDF, laid out like the team's "Daily Onboarding Report" sheet:
 * registration & account performance against a comparison day (default: same day last
 * month), KYC rejection reasons, and the overnight KYC hours (23:00 previous day – 07:59).
 */
import { queryAll } from '@/lib/database';
import { createReportPdf } from '@/lib/report-pdf';
import { TOTAL_REAL_ACCOUNT_LABEL } from './definitions';
import type { OnboardingReport } from './metrics';
import { REPORT_TIMEZONE, addDays, resolvePeriod } from './periods';
import { GUIDE_CATEGORIES } from './rejection-reasons';
import { loadOnboardingReport } from './service';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TZ = `'${REPORT_TIMEZONE}'`;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Overnight hours shown in the sheet: 23 is the previous day's backlog, then 00–07. */
export const OVERNIGHT_HOURS = [23, 0, 1, 2, 3, 4, 5, 6, 7] as const;

export interface HourRow { hour: number; auto: number; manual: number }
export interface DailyOnboardingPdfInput {
  date: string;
  compareDate: string;
  current: OnboardingReport;
  compare: OnboardingReport;
  hours: { current: HourRow[]; compare: HourRow[] };
}

export const isIsoDate = (value: string | null | undefined): value is string => !!value && DATE_RE.test(value) && !Number.isNaN(Date.parse(value));

/** Same day of the previous month, clamped to that month's last day (31 Mar → 28/29 Feb). */
export function sameDayPreviousMonth(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  const last = new Date(Date.UTC(year, month - 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 2, Math.min(day, last))).toISOString().slice(0, 10);
}

export const longDate = (date: string) => {
  const d = new Date(`${date}T00:00:00Z`);
  return `${WEEKDAYS[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()].slice(0, 3)} ${d.getUTCFullYear()}`;
};
const shortDate = (date: string) => `${Number(date.slice(8, 10))} ${MONTHS[Number(date.slice(5, 7)) - 1].slice(0, 3)} ${date.slice(0, 4)}`;
const fullDate = (date: string) => `${Number(date.slice(8, 10))} ${MONTHS[Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}`;
const num = (value: number | null | undefined) => (value === null || value === undefined ? 'No data' : value.toLocaleString('id-ID'));
const hourLabel = (hour: number) => `${String(hour).padStart(2, '0')}:00–${String(hour).padStart(2, '0')}:59${hour === 23 ? ' (backlog prev. date)' : ''}`;

export function dailyOnboardingPdfFileName(date: string): string {
  return `Daily-Onboarding-Report-${date}.pdf`;
}

/** KYC decisions (Approved or Rejected) per WIB hour from 23:00 the day before to 07:59, split auto_kyc / manual_kyc. */
export async function loadOvernightKycHours(date: string): Promise<HourRow[]> {
  const rows = await queryAll<{ hour: string; step: string; events: string }>(
    `SELECT EXTRACT(HOUR FROM e.event_at AT TIME ZONE ${TZ})::int::text AS hour, e.step, COUNT(*)::text AS events
     FROM onboarding_events e
     WHERE e.event_at >= ((?::date)::timestamp + interval '23 hours') AT TIME ZONE ${TZ}
       AND e.event_at < ((?::date)::timestamp + interval '8 hours') AT TIME ZONE ${TZ}
       AND e.step IN ('auto_kyc', 'manual_kyc') AND e.step_status IN ('Approved', 'Rejected')
     GROUP BY 1, 2`,
    [addDays(date, -1), date],
  );
  return overnightRows(rows.map(row => ({ hour: Number(row.hour), step: row.step, events: Number(row.events) })));
}

export function overnightRows(groups: Array<{ hour: number; step: string; events: number }>): HourRow[] {
  return OVERNIGHT_HOURS.map(hour => ({
    hour,
    auto: groups.filter(g => g.hour === hour && g.step === 'auto_kyc').reduce((sum, g) => sum + g.events, 0),
    manual: groups.filter(g => g.hour === hour && g.step === 'manual_kyc').reduce((sum, g) => sum + g.events, 0),
  }));
}

export async function loadDailyOnboardingPdfInput(date: string, compareDate: string): Promise<DailyOnboardingPdfInput> {
  const day = (anchor: string) => loadOnboardingReport(resolvePeriod({ preset: 'day', anchor }), 'day');
  const [current, compare, currentHours, compareHours] = await Promise.all([
    day(date), day(compareDate), loadOvernightKycHours(date), loadOvernightKycHours(compareDate),
  ]);
  return { date, compareDate, current, compare, hours: { current: currentHours, compare: compareHours } };
}

export function performanceRows(report: OnboardingReport): Array<{ label: string; value: number | null; note: string }> {
  const t = report.total;
  const noOnboarding = t.registrations === null;
  const v = (value: number) => (noOnboarding ? null : value);
  return [
    { label: 'Total Case Registrations', value: t.registrations, note: 'All submissions recorded for the selected date, including repeat submissions.' },
    { label: 'KYC Manual Rejected', value: v(t.kycRejected), note: 'Applications rejected through manual KYC review.' },
    { label: 'KYC Manual Approve', value: v(t.manualKycApproved), note: 'Manual approvals with demo trading not yet completed.' },
    { label: 'KYC Auto Approved', value: v(t.autoKycApproved), note: 'Approvals through the automatic KYC process.' },
    { label: 'First Account', value: v(t.firstAccount), note: 'First trading accounts activated.' },
    { label: 'Additional Account', value: v(t.additionalAccount), note: 'Additional trading accounts activated.' },
    { label: TOTAL_REAL_ACCOUNT_LABEL, value: v(t.realAccountApproved), note: 'Activated real accounts plus manual KYC approvals.' },
    { label: 'First Time Deposit (FTD)', value: t.ftd, note: 'First-time deposits recorded on the selected date.' },
  ];
}

export function rejectionRows(current: OnboardingReport, compare: OnboardingReport): Array<{ label: string; current: number | null; compare: number | null }> {
  const byId = (report: OnboardingReport) => new Map((report.rejectionReasons?.reasons ?? []).map(reason => [reason.categoryId, reason]));
  const a = byId(current);
  const b = byId(compare);
  const order = GUIDE_CATEGORIES.map(category => category.id);
  const ids = [...new Set([...a.keys(), ...b.keys()])].sort((x, y) => {
    const ix = order.indexOf(x); const iy = order.indexOf(y);
    return (ix < 0 ? 999 : ix) - (iy < 0 ? 999 : iy);
  });
  return ids.map(id => ({
    label: (a.get(id) ?? b.get(id))!.categoryLabel,
    current: current.rejectionReasons ? a.get(id)?.total ?? 0 : null,
    compare: compare.rejectionReasons ? b.get(id)?.total ?? 0 : null,
  }));
}

export async function renderDailyOnboardingPdf(input: DailyOnboardingPdfInput, generatedAt = new Date()): Promise<Buffer> {
  const { date, compareDate, current, compare } = input;
  const pdf = await createReportPdf({ title: 'Daily Onboarding Report', subtitle: `${longDate(date)} · compared with ${longDate(compareDate)}`, generatedAt });

  pdf.h2('Registration & Account Performance');
  const cur = performanceRows(current);
  const cmp = performanceRows(compare);
  pdf.table(
    [['Metric', shortDate(date), shortDate(compareDate), 'Change', 'Definition'],
      ...cur.map((row, index) => {
        const before = cmp[index].value;
        const change = row.value === null || before === null ? '–' : `${row.value - before >= 0 ? '+' : ''}${(row.value - before).toLocaleString('id-ID')}`;
        return [row.label, num(row.value), num(before), change, row.note];
      })],
    [24, 12, 12, 9, 47],
    { align: ['left', 'right', 'right', 'right', 'left'] },
  );
  if (current.total.registrations === null) pdf.note(`No onboarding upload covers ${fullDate(date)} yet, so its counts show "No data" rather than 0.`);

  pdf.h2('KYC Rejection');
  const reasons = rejectionRows(current, compare);
  if (!reasons.length) {
    pdf.paragraph('No KYC rejection reasons are loaded for these dates (the user_approved export has not been uploaded).');
  } else {
    pdf.table(
      [['Rejection Reason', shortDate(date), shortDate(compareDate)], ...reasons.map(row => [row.label, num(row.current), num(row.compare)])],
      [50, 25, 25],
      { align: ['left', 'right', 'right'] },
    );
    const top = reasons.filter(row => (row.current ?? 0) > 0).sort((x, y) => (y.current ?? 0) - (x.current ?? 0)).slice(0, 3);
    if (top.length) pdf.paragraph(`Summary: the most frequently reported rejection reasons on ${fullDate(date)} were ${top.map(row => `${row.label} (${num(row.current)})`).join(', ')}.`);
    pdf.note('A single client may have several rejection reasons in one record, so categories can overlap and total reason occurrences may exceed the number of rejected records.');
  }

  pdf.h2('Overnight KYC Processing (WIB)');
  const totals = (rows: HourRow[]) => rows.reduce((acc, row) => ({ auto: acc.auto + row.auto, manual: acc.manual + row.manual }), { auto: 0, manual: 0 });
  const cells = (row: { auto: number; manual: number }) => [num(row.auto), num(row.manual), num(row.auto + row.manual)];
  const a = input.hours.current;
  const b = input.hours.compare;
  pdf.table(
    [['Hours', `${shortDate(date)} Auto`, 'Manual', 'Total', `${shortDate(compareDate)} Auto`, 'Manual', 'Total'],
      ...a.map((row, index) => [hourLabel(row.hour), ...cells(row), ...cells(b[index] ?? { auto: 0, manual: 0 })]),
      ['Total', ...cells(totals(a)), ...cells(totals(b))]],
    [34, 13, 11, 11, 13, 11, 11],
    { align: ['left', 'right', 'right', 'right', 'right', 'right', 'right'], emphasis: [a.length + 1] },
  );
  pdf.note('Auto = auto_kyc decisions, Manual = manual_kyc decisions (approved or rejected) by event time in WIB. 23:00–23:59 is the previous date\'s backlog.');
  return pdf.finish();
}
