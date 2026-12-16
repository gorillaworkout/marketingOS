/**
 * Daily Onboarding Report: pure rules shared by the page, PDF and Excel export (no database or
 * pdfkit imports). Definitions were checked against the team's "Daily Onboarding Report
 * (December)" sheets:
 *  - "KYC Auto Approved" is the first accounts opened automatically, so
 *    manual approve + auto approved + additional account = total real account
 *  - rejection reasons: staff manual_kyc rejections of the day, counted by keyword anywhere in the
 *    remark, so one remark adds to several reasons
 *  - overnight hours: auto_kyc submissions by create time, split by approval method
 */
import { TOTAL_REAL_ACCOUNT_LABEL } from './definitions';

export interface DayPerformance {
  registrations: number | null;
  kycRejected: number;
  manualKycApproved: number;
  firstAccount: number;
  additionalAccount: number;
  realAccountApproved: number;
  ftd: number | null;
}
export interface HourRow { hour: number; auto: number; manual: number }
export interface OnboardingDay {
  date: string;
  performance: DayPerformance;
  /** Counts in REJECTION_REASONS order; null when no user_approved export covers the day. */
  rejections: number[] | null;
  hours: HourRow[] | null;
}
/** One report: the day and the day it is compared with. */
export interface OnboardingDailyReport { current: OnboardingDay; compare: OnboardingDay }

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const isIsoDate = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().startsWith(value);

/** Same day of the previous month, clamped to that month's last day (31 Mar → 28/29 Feb). */
export function sameDayPreviousMonth(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  const last = new Date(Date.UTC(year, month - 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 2, Math.min(day, last))).toISOString().slice(0, 10);
}

/** "Tuesday, 1 Dec 2026" */
export const longDate = (date: string) => {
  const d = new Date(`${date}T00:00:00Z`);
  return `${WEEKDAYS[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()].slice(0, 3)} ${d.getUTCFullYear()}`;
};
export const monthTitle = (date: string) => `${MONTHS[Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}`;

export interface PerformanceRow { key: keyof DayPerformance; label: string; note: string; value: number | null }

export function performanceRows({ performance: p }: OnboardingDay): PerformanceRow[] {
  const v = (value: number) => (p.registrations === null ? null : value);
  return [
    { key: 'registrations', label: 'Total Case Registrations', value: p.registrations, note: 'All submissions recorded for the selected date, including repeat submissions.' },
    { key: 'kycRejected', label: 'KYC Manual Rejected', value: v(p.kycRejected), note: 'Applications rejected through manual KYC review.' },
    { key: 'manualKycApproved', label: 'KYC Manual Approve', value: v(p.manualKycApproved), note: 'Manual approvals with demo trading not yet completed.' },
    { key: 'firstAccount', label: 'KYC Auto Approved', value: v(p.firstAccount), note: 'First accounts added through the automatic process.' },
    { key: 'additionalAccount', label: 'Additional Account', value: v(p.additionalAccount), note: 'Additional accounts added for clients who already have one.' },
    { key: 'realAccountApproved', label: TOTAL_REAL_ACCOUNT_LABEL, value: v(p.realAccountApproved), note: 'Source total real accounts plus manual KYC approvals.' },
    { key: 'ftd', label: 'First Time Deposit (FTD)', value: p.ftd, note: 'First-time deposits recorded on the selected report date.' },
  ];
}

/** Sheet reasons in sheet order, matched on the uppercase remark (Indonesian and English templates). */
const REASON_RULES: Array<[label: string, pattern: RegExp]> = [
  ['KTP', /KTP/],
  ['Selfie', /SELFIE/],
  ['Personal information', /DATA DIRI|PERSONAL INFORMATION/],
  ['Employment information', /PEKERJAAN|YOUR EMPLOYMENT/],
  ['Contact person information', /CONTACT PERSON|KONTAK DARURAT|EMERGENCY CONTACT/],
  ['Source of funds information', /SUMBER DANA|SOURCE OF FUNDS/],
  ['Bank account information (including additional bank accounts)', /REKENING|BANK ACCOUNT/],
  ['Investment experience information', /PENGALAMAN (TRADING|INVESTASI)|TRADING EXPERIENCE/],
  ['Duplicate account information', /SUDAH PERNAH|DUPLICATE ACCOUNT/],
  ['Forbidden occupation information', /TIDAK BISA MENERIMA ANDA|FORBIDD?EN OCCUPATION/],
  ['Demo account', /DEMO BELUM DITRANSAKSIKAN|DEMO ACCOUNT HAS NO TRANSACTION/],
];
export const REJECTION_REASONS = [...REASON_RULES.map(([label]) => label), 'Others'];

/** Counts per REJECTION_REASONS for one day's staff rejection remarks; a remark that fits no reason is "Others". */
export function countRejectionReasons(remarks: string[]): number[] {
  const counts = REJECTION_REASONS.map(() => 0);
  for (const remark of remarks) {
    const text = remark.replace(/\s+/g, ' ').toUpperCase();
    let matched = false;
    REASON_RULES.forEach(([, pattern], index) => { if (pattern.test(text)) { counts[index] += 1; matched = true; } });
    if (!matched) counts[counts.length - 1] += 1;
  }
  return counts;
}

export function topRejections(day: OnboardingDay, limit = 3): Array<{ label: string; count: number }> {
  return (day.rejections ?? []).map((count, index) => ({ label: REJECTION_REASONS[index], count }))
    .filter(row => row.count > 0).sort((a, b) => b.count - a.count).slice(0, limit);
}
export const REJECTION_NOTE = 'A single client may have multiple rejection reasons in one record, so categories can overlap and total reason occurrences may exceed the number of rejected records.';

/** Overnight hours shown in the sheet: 23 is the previous day's backlog, then 00–07. */
export const OVERNIGHT_HOURS = [23, 0, 1, 2, 3, 4, 5, 6, 7] as const;
export const hourLabel = (hour: number) => `${String(hour).padStart(2, '0')}:00–${String(hour).padStart(2, '0')}:59${hour === 23 ? ' (backlog prev. date)' : ''}`;

export function overnightRows(groups: Array<{ hour: number; method: string; count: number }>): HourRow[] {
  const total = (hour: number, method: string) => groups.filter(g => g.hour === hour && g.method.toLowerCase() === method).reduce((sum, g) => sum + g.count, 0);
  return OVERNIGHT_HOURS.map(hour => ({ hour, auto: total(hour, 'auto'), manual: total(hour, 'manual') }));
}
export const sumHours = (rows: HourRow[]) => rows.reduce((acc, row) => ({ auto: acc.auto + row.auto, manual: acc.manual + row.manual }), { auto: 0, manual: 0 });
