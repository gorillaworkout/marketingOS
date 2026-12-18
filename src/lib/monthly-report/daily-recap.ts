/**
 * Weekly and monthly recap of the Daily Onboarding Report: one row per day, the period total and
 * the total of the same days last month (the days each daily sheet is compared with). Pure,
 * shared by the recap PDF and the Summary sheet of the Excel export. A day without an upload adds
 * nothing; a total is null only when no day in the period has that figure.
 */
import { OVERNIGHT_HOURS, performanceRows, type HourRow, type OnboardingDailyReport, type OnboardingDay } from './daily-sheet';

/** Column headings for the recap tables, in performanceRows() order. */
export const RECAP_SHORT_LABELS = ['Registrations', 'Manual rejected', 'Manual approve', 'Auto approved', 'Additional account', 'Total real account', 'FTD'];

export interface OnboardingRecap {
  labels: string[];
  rows: Array<{ date: string; values: Array<number | null> }>;
  total: Array<number | null>;
  compareTotal: Array<number | null>;
  rejections: number[] | null;
  compareRejections: number[] | null;
  hours: HourRow[] | null;
  compareHours: HourRow[] | null;
}

const addUp = (lists: Array<Array<number | null>>, width: number) => Array.from({ length: width }, (_, index) => {
  const values = lists.map(list => list[index]).filter((value): value is number => value !== null && value !== undefined);
  return values.length ? values.reduce((a, b) => a + b, 0) : null;
});

function addReasons(days: OnboardingDay[]): number[] | null {
  const lists = days.map(day => day.rejections).filter((list): list is number[] => list !== null);
  if (!lists.length) return null;
  return lists[0].map((_, index) => lists.reduce((sum, list) => sum + list[index], 0));
}

function addHours(days: OnboardingDay[]): HourRow[] | null {
  const lists = days.map(day => day.hours).filter((list): list is HourRow[] => list !== null);
  if (!lists.length) return null;
  return OVERNIGHT_HOURS.map(hour => lists.reduce((acc, list) => {
    const row = list.find(item => item.hour === hour);
    return { hour, auto: acc.auto + (row?.auto ?? 0), manual: acc.manual + (row?.manual ?? 0) };
  }, { hour, auto: 0, manual: 0 }));
}

export function onboardingRecap(reports: OnboardingDailyReport[]): OnboardingRecap {
  const current = reports.map(report => report.current);
  const compare = reports.map(report => report.compare);
  const values = (day: OnboardingDay) => performanceRows(day).map(row => row.value);
  const labels = reports.length ? performanceRows(current[0]).map(row => row.label) : [];
  return {
    labels,
    rows: current.map(day => ({ date: day.date, values: values(day) })),
    total: addUp(current.map(values), labels.length),
    compareTotal: addUp(compare.map(values), labels.length),
    rejections: addReasons(current),
    compareRejections: addReasons(compare),
    hours: addHours(current),
    compareHours: addHours(compare),
  };
}
