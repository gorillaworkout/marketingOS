/** Loads Daily Onboarding Report days (one or a month) with one set of queries per date range. */
import { queryAll } from '@/lib/database';
import { buildOnboardingReport } from './metrics';
import { REPORT_TIMEZONE, addDays, resolvePeriod } from './periods';
import { isStaffRejection } from './rejection-reasons';
import { loadCombinedFtdSpan, loadCoverage, loadPeriodData } from './store';
import { countRejectionReasons, overnightRows, sameDayPreviousMonth, type OnboardingDailyReport, type OnboardingDay } from './daily-sheet';

const WIB = (column: string) => `(${column} AT TIME ZONE '${REPORT_TIMEZONE}')`;
const RANGE = (column: string) => `${column} >= (?::date)::timestamp AT TIME ZONE '${REPORT_TIMEZONE}' AND ${column} < (?::date + 1)::timestamp AT TIME ZONE '${REPORT_TIMEZONE}'`;

interface RejectionRow extends Record<string, unknown> { day: string; approver: string; approval_method: string | null; step: string | null; remark: string | null; rejected_reason: string | null; approved_status: string | null; success_status: string | null }

async function loadRemarks(from: string, to: string): Promise<Map<string, string[]>> {
  const finished = 'COALESCE(finished_time, create_time)';
  const rows = await queryAll<RejectionRow>(
    `SELECT to_char(${WIB(finished)}, 'YYYY-MM-DD') AS day, approver, approval_method, step, remark, rejected_reason, approved_status, success_status
     FROM onboarding_user_approved WHERE step = 'manual_kyc' AND ${RANGE(finished)}`,
    [from, to],
  );
  const byDay = new Map<string, string[]>();
  for (const row of rows) {
    if (!isStaffRejection({ approver: row.approver, approvalMethod: row.approval_method, step: row.step, remark: row.remark, approvedStatus: row.approved_status, successStatus: row.success_status })) continue;
    const remarks = byDay.get(row.day) ?? [];
    remarks.push(row.remark?.trim() || row.rejected_reason || '');
    byDay.set(row.day, remarks);
  }
  return byDay;
}

/** auto_kyc submissions by report day: 23:00 belongs to the next day's sheet. */
async function loadHourGroups(from: string, to: string) {
  const created = WIB('create_time');
  return queryAll<{ day: string; hour: number; method: string; count: number }>(
    `SELECT to_char(${created} + interval '1 hour', 'YYYY-MM-DD') AS day, EXTRACT(HOUR FROM ${created})::int AS hour,
            COALESCE(approval_method, '') AS method, COUNT(*)::int AS count
     FROM onboarding_user_approved
     WHERE step = 'auto_kyc' AND ${RANGE('create_time')} AND EXTRACT(HOUR FROM ${created}) IN (23, 0, 1, 2, 3, 4, 5, 6, 7)
     GROUP BY 1, 2, 3`,
    [addDays(from, -1), to],
  );
}

/** Days on which the user_approved export has any submission; other days show "No data". */
async function loadApprovalDays(from: string, to: string): Promise<Set<string>> {
  const rows = await queryAll<{ day: string }>(`SELECT DISTINCT to_char(${WIB('create_time')}, 'YYYY-MM-DD') AS day FROM onboarding_user_approved WHERE ${RANGE('create_time')}`, [from, to]);
  return new Set(rows.map(row => row.day));
}

export async function loadOnboardingDays(from: string, to: string): Promise<Map<string, OnboardingDay>> {
  const period = resolvePeriod({ preset: 'custom', from, to });
  const [ftdSpan, coverage] = await Promise.all([loadCombinedFtdSpan(), loadCoverage()]);
  const [data, remarks, hours, approvalDays] = await Promise.all([loadPeriodData(period.range, ftdSpan), loadRemarks(from, to), loadHourGroups(from, to), loadApprovalDays(from, to)]);
  // Only the per-day values are read, so the previous period is not loaded.
  const report = buildOnboardingReport({ period, granularity: 'day', current: data, previous: data, coverage });
  return new Map(report.daily.map(({ from: date, values }) => [date, {
    date,
    performance: {
      registrations: values.registrations, kycRejected: values.kycRejected, manualKycApproved: values.manualKycApproved, firstAccount: values.firstAccount,
      additionalAccount: values.additionalAccount, realAccountApproved: values.realAccountApproved, ftd: values.ftd,
    },
    rejections: approvalDays.has(date) ? countRejectionReasons(remarks.get(date) ?? []) : null,
    hours: approvalDays.has(date) ? overnightRows(hours.filter(row => row.day === date)) : null,
  }]));
}

export async function loadOnboardingDaily(date: string, compareDate = sameDayPreviousMonth(date)): Promise<OnboardingDailyReport> {
  const [current, compare] = await Promise.all([loadOnboardingDays(date, date), loadOnboardingDays(compareDate, compareDate)]);
  return { current: current.get(date) as OnboardingDay, compare: compare.get(compareDate) as OnboardingDay };
}

/** Every day from `from` to `to`, each compared with the same day of the previous month. */
export async function loadOnboardingRange(from: string, to: string): Promise<OnboardingDailyReport[]> {
  if (from > to) return [];
  const dates: string[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) dates.push(date);
  const [current, compare] = await Promise.all([loadOnboardingDays(from, to), loadOnboardingDays(sameDayPreviousMonth(from), sameDayPreviousMonth(to))]);
  return dates.map(date => ({ current: current.get(date) as OnboardingDay, compare: compare.get(sameDayPreviousMonth(date)) as OnboardingDay }));
}

/** Every day of `month` up to `through`, each compared with the same day of the previous month. */
export async function loadOnboardingMonth(month: string, through: string): Promise<OnboardingDailyReport[]> {
  const first = `${month}-01`;
  let last = first;
  while (addDays(last, 1).startsWith(month) && addDays(last, 1) <= through) last = addDays(last, 1);
  return first > through ? [] : loadOnboardingRange(first, last);
}
