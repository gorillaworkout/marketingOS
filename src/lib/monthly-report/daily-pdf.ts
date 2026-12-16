/** Daily Onboarding Report PDF, laid out like the team's sheet. The rules live in daily-sheet.ts. */
import { createReportPdf } from '@/lib/report-pdf';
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
