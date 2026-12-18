/** Daily Onboarding Report PDF, laid out like the team's sheet. The rules live in daily-sheet.ts. */
import { createReportPdf } from '@/lib/report-pdf';
import { RECAP_SHORT_LABELS, type OnboardingRecap } from './daily-recap';
import { REJECTION_NOTE, REJECTION_REASONS, hourLabel, longDate, performanceRows, sumHours, topRejections, type HourRow, type OnboardingDailyReport } from './daily-sheet';

const num = (value: number | null | undefined) => (value === null || value === undefined ? 'No data' : value.toLocaleString('id-ID'));
const shortDate = (date: string) => longDate(date).split(', ')[1];

export function dailyOnboardingPdfFileName(date: string): string {
  return `Daily-Onboarding-Report-${date}.pdf`;
}

export async function renderDailyOnboardingPdf({ current, compare }: OnboardingDailyReport, generatedAt = new Date()): Promise<Buffer> {
  const pdf = await createReportPdf({ title: 'Daily Onboarding Report', subtitle: `${longDate(current.date)} · compared with ${longDate(compare.date)}`, generatedAt });
  const day = shortDate(current.date);
  const before = shortDate(compare.date);

  pdf.h2('Registration & Account Performance');
  const compareRows = performanceRows(compare);
  pdf.table(
    [['Metric', day, before, 'Change', 'Definition'],
      ...performanceRows(current).map((row, index) => {
        const previous = compareRows[index].value;
        const change = row.value === null || previous === null ? '–' : `${row.value - previous >= 0 ? '+' : ''}${(row.value - previous).toLocaleString('id-ID')}`;
        return [row.label, num(row.value), num(previous), change, row.note];
      })],
    [24, 12, 12, 9, 47],
    { align: ['left', 'right', 'right', 'right', 'left'] },
  );
  if (current.performance.registrations === null) pdf.note(`No onboarding upload covers ${day} yet, so its counts show "No data" rather than 0.`);

  pdf.h2('KYC Rejection');
  pdf.table(
    [['Rejection Reason', day, before], ...REJECTION_REASONS.map((label, index) => [label, num(current.rejections?.[index]), num(compare.rejections?.[index])])],
    [50, 25, 25],
    { align: ['left', 'right', 'right'] },
  );
  const top = topRejections(current);
  if (top.length) pdf.paragraph(`Summary: the most frequently reported rejection reasons were ${top.map(row => `${row.label} (${num(row.count)})`).join(', ')}.`);
  pdf.note(`Note: ${REJECTION_NOTE}`);

  pdf.h2('Overnight KYC Submissions (WIB)');
  const cells = (row: { auto: number; manual: number } | undefined) => (row ? [num(row.auto), num(row.manual), num(row.auto + row.manual)] : ['No data', '', '']);
  const totals = (rows: HourRow[] | null) => (rows ? sumHours(rows) : undefined);
  const hours = (current.hours ?? compare.hours ?? []).map(row => row.hour);
  pdf.table(
    [['Hours', `${day} Auto`, 'Manual', 'Total', `${before} Auto`, 'Manual', 'Total'],
      ...hours.map((hour, index) => [hourLabel(hour), ...cells(current.hours?.[index]), ...cells(compare.hours?.[index])]),
      ['Total', ...cells(totals(current.hours)), ...cells(totals(compare.hours))]],
    [34, 13, 11, 11, 13, 11, 11],
    { align: ['left', 'right', 'right', 'right', 'right', 'right', 'right'], emphasis: [hours.length + 1] },
  );
  pdf.note('KYC submissions by the hour they came in. Auto = handled automatically, Manual = routed to manual review. 23:00–23:59 is the previous date\'s backlog.');
  return pdf.finish();
}

export function onboardingRecapPdfFileName(fileKey: string): string {
  return `Daily-Onboarding-Report-${fileKey}.pdf`;
}

/** Weekly or monthly recap: one row per day, the period total and the same days last month. */
export async function renderOnboardingRecapPdf(recap: OnboardingRecap, title: { label: string; cutNote?: string }, generatedAt = new Date()): Promise<Buffer> {
  const pdf = await createReportPdf({ title: 'Onboarding Report · Recap', subtitle: `${title.label} · compared with the same days last month`, generatedAt });
  if (title.cutNote) pdf.note(title.cutNote);
  if (!recap.rows.length) {
    pdf.paragraph('No report days in this period yet.');
    return pdf.finish();
  }
  const change = (now: number | null, before: number | null) => (now === null || before === null ? '–' : `${now - before >= 0 ? '+' : ''}${(now - before).toLocaleString('id-ID')}`);
  const align: Array<'left' | 'right'> = ['left', ...RECAP_SHORT_LABELS.map(() => 'right' as const)];
  const widths = [16, 12, 12, 12, 12, 12, 12, 10];
  const rows = recap.rows.length;

  pdf.h2('Registration & Account Performance');
  pdf.table([
    ['Date', ...RECAP_SHORT_LABELS],
    ...recap.rows.map(row => [shortDate(row.date), ...row.values.map(num)]),
    ['Total', ...recap.total.map(num)],
    ['Same days last month', ...recap.compareTotal.map(num)],
    ['Change', ...recap.total.map((value, index) => change(value, recap.compareTotal[index]))],
  ], widths, { align, emphasis: [rows + 1], fontSize: 7.5 });
  if (recap.rows.some(row => row.values[0] === null)) pdf.note('Days without an onboarding upload show "No data" and add nothing to the total.');

  pdf.h2('KYC Rejection (period total)');
  pdf.table(
    [['Rejection Reason', 'This period', 'Same days last month', 'Change'],
      ...REJECTION_REASONS.map((label, index) => {
        const now = recap.rejections?.[index] ?? null;
        const before = recap.compareRejections?.[index] ?? null;
        return [label, num(now), num(before), change(now, before)];
      })],
    [46, 18, 20, 16],
    { align: ['left', 'right', 'right', 'right'] },
  );
  pdf.note(`Note: ${REJECTION_NOTE}`);

  pdf.h2('Overnight KYC Submissions (period total, WIB)');
  const cells = (row: { auto: number; manual: number } | undefined) => (row ? [num(row.auto), num(row.manual), num(row.auto + row.manual)] : ['No data', '', '']);
  const hours = (recap.hours ?? recap.compareHours ?? []).map(row => row.hour);
  const totals = (list: HourRow[] | null) => (list ? sumHours(list) : undefined);
  pdf.table(
    [['Hours', 'Auto', 'Manual', 'Total', 'Last month Auto', 'Manual', 'Total'],
      ...hours.map((hour, index) => [hourLabel(hour), ...cells(recap.hours?.[index]), ...cells(recap.compareHours?.[index])]),
      ['Total', ...cells(totals(recap.hours)), ...cells(totals(recap.compareHours))]],
    [34, 11, 11, 11, 15, 9, 9],
    { align: ['left', 'right', 'right', 'right', 'right', 'right', 'right'], emphasis: [hours.length + 1] },
  );
  pdf.note('Each hour adds up that hour over every day in the period. 23:00–23:59 is the previous date\'s backlog. Daily detail is in the Excel export, one sheet per day.');
  return pdf.finish();
}
