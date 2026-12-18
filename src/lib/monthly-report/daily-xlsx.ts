/** Monthly "Daily Onboarding Report" workbook: one sheet per day, same layout as the team's file. */
import ExcelJS from 'exceljs';
import { RECAP_SHORT_LABELS, type OnboardingRecap } from './daily-recap';
import { REJECTION_NOTE, REJECTION_REASONS, hourLabel, longDate, monthTitle, performanceRows, topRejections, type OnboardingDailyReport, type OnboardingDay } from './daily-sheet';

const TEAL = 'FF1A8A96';
const SOFT = 'FFE6F7F9';

export const onboardingMonthFileName = (month: string) => `Daily-Onboarding-Report-${month}.xlsx`;

export const onboardingExportFileName = (fileKey: string) => `Daily-Onboarding-Report-${fileKey}.xlsx`;

/** One sheet per day; with `summary`, a Summary sheet of the recap comes first (weekly and monthly exports). */
export async function buildOnboardingMonthWorkbook(reports: OnboardingDailyReport[], summary?: { recap: OnboardingRecap; label: string }): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'MarketingOS';
  if (summary && reports.length) addSummary(workbook, summary.recap, summary.label);
  for (const report of reports) addSheet(workbook, report);
  if (!reports.length) workbook.addWorksheet('No data').getCell('A1').value = 'No report days in this month yet.';
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function addSheet(workbook: ExcelJS.Workbook, { current, compare }: OnboardingDailyReport) {
  const { date } = current;
  const name = longDate(date).split(' ').slice(1, 3).join(' ').toUpperCase();
  const sheet = workbook.addWorksheet(name, { views: [{ showGridLines: false }], pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 1 } });
  sheet.columns = [{ width: 44 }, { width: 32 }, { width: 44 }, { width: 60 }, { width: 12 }, { width: 12 }];
  const border: Partial<ExcelJS.Borders> = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
  const fill = (argb: string): ExcelJS.Fill => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
  const row = (index: number, values: ExcelJS.CellValue[], head = false) => values.forEach((value, col) => {
    const cell = sheet.getCell(index, col + 1);
    Object.assign(cell, { value, border, alignment: { wrapText: true, vertical: 'middle', horizontal: head || typeof value === 'number' || value === 'No data' ? 'center' : 'left' } });
    if (typeof value === 'number') cell.numFmt = '#,##0';
    if (head) Object.assign(cell, { font: { bold: true }, fill: fill(SOFT) });
  });
  const band = (index: number, text: string) => {
    sheet.mergeCells(index, 1, index, 4);
    Object.assign(sheet.getCell(index, 1), { value: text, font: { bold: true, color: { argb: 'FFFFFFFF' } }, fill: fill(TEAL), alignment: { horizontal: 'center' } });
  };
  const value = (n: number | null | undefined) => n ?? 'No data';

  sheet.mergeCells('A1:D1'); sheet.mergeCells('A2:D2');
  Object.assign(sheet.getCell('A1'), { value: 'Daily Onboarding Report', font: { bold: true, size: 16 }, alignment: { horizontal: 'center' } });
  Object.assign(sheet.getCell('A2'), { value: monthTitle(date), alignment: { horizontal: 'center' } });

  band(4, 'Registration & Account Performance');
  row(5, ['', longDate(date), longDate(compare.date), ''], true);
  const before = performanceRows(compare);
  performanceRows(current).forEach((item, index) => row(6 + index, [item.label, value(item.value), value(before[index].value), item.note]));

  band(15, 'KYC Rejection');
  sheet.mergeCells('A16:B16'); sheet.mergeCells('C16:D16');
  row(16, [longDate(date)], true);
  Object.assign(sheet.getCell('C16'), { value: longDate(compare.date), font: { bold: true }, fill: fill(SOFT), border, alignment: { horizontal: 'center' } });
  row(17, ['Rejection Reason', 'Count', 'Rejection Reason', 'Count'], true);
  REJECTION_REASONS.forEach((label, index) => row(18 + index, [label.toUpperCase(), value(current.rejections?.[index]), label.toUpperCase(), value(compare.rejections?.[index])]));
  const top = topRejections(current);
  sheet.mergeCells('B31:D31');
  row(31, ['Summary', top.length ? `The most frequently reported rejection reasons were ${top.map(item => `${item.label.toUpperCase()} (${item.count})`).join(', ')}.` : 'No rejection reasons recorded.']);
  sheet.mergeCells('A32:D32');
  row(32, [`Note: ${REJECTION_NOTE}`]);
  sheet.getRow(31).height = 32; sheet.getRow(32).height = 32;

  row(34, ['Date', 'Hours', 'Auto', 'Manual', 'Total'], true);
  const block = (start: number, day: OnboardingDay) => {
    if (!day.hours) { row(start, [longDate(day.date), 'No data']); return start + 1; }
    day.hours.forEach((item, index) => {
      const at = start + index;
      row(at, ['', hourLabel(item.hour), item.auto, item.manual, { formula: `SUM(C${at}:D${at})`, result: item.auto + item.manual }]);
      sheet.getCell(at, 5).alignment = { horizontal: 'center' };
    });
    const end = start + day.hours.length - 1;
    sheet.mergeCells(start, 1, end, 1);
    Object.assign(sheet.getCell(start, 1), { value: longDate(day.date), alignment: { horizontal: 'center', vertical: 'middle' } });
    Object.assign(sheet.getCell(start, 6), { value: { formula: `SUM(E${start}:E${end})`, result: day.hours.reduce((sum, item) => sum + item.auto + item.manual, 0) }, font: { bold: true } });
    return end + 1;
  };
  block(block(35, compare), current);
}

function addSummary(workbook: ExcelJS.Workbook, recap: OnboardingRecap, label: string) {
  const sheet = workbook.addWorksheet('Summary', { views: [{ showGridLines: false }], pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  sheet.columns = [{ width: 44 }, ...RECAP_SHORT_LABELS.map(() => ({ width: 18 }))];
  const border: Partial<ExcelJS.Borders> = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
  const fill = (argb: string): ExcelJS.Fill => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
  const put = (index: number, values: ExcelJS.CellValue[], style: 'head' | 'total' | 'plain' = 'plain') => values.forEach((value, col) => {
    const cell = sheet.getCell(index, col + 1);
    Object.assign(cell, { value, border, alignment: { horizontal: col === 0 ? 'left' : 'right', vertical: 'middle', wrapText: true } });
    if (typeof value === 'number' || (value && typeof value === 'object' && 'formula' in value)) cell.numFmt = '#,##0';
    if (style !== 'plain') Object.assign(cell, { font: { bold: true }, fill: fill(SOFT) });
  });
  const band = (index: number, text: string, width: number) => {
    sheet.mergeCells(index, 1, index, width);
    Object.assign(sheet.getCell(index, 1), { value: text, font: { bold: true, color: { argb: 'FFFFFFFF' } }, fill: fill(TEAL), alignment: { horizontal: 'center' } });
  };
  const value = (n: number | null | undefined) => n ?? 'No data';
  const change = (now: number | null | undefined, before: number | null | undefined) => (now === null || now === undefined || before === null || before === undefined ? '–' : now - before);
  const width = RECAP_SHORT_LABELS.length + 1;

  sheet.mergeCells(1, 1, 1, width);
  Object.assign(sheet.getCell('A1'), { value: `Onboarding Report Recap · ${label}`, font: { bold: true, size: 14 }, alignment: { horizontal: 'center' } });
  sheet.mergeCells(2, 1, 2, width);
  Object.assign(sheet.getCell('A2'), { value: 'Compared with the same days last month. Daily detail is on the sheets after this one.', alignment: { horizontal: 'center' } });

  band(4, 'Registration & Account Performance', width);
  put(5, ['Date', ...RECAP_SHORT_LABELS], 'head');
  const first = 6;
  recap.rows.forEach((row, index) => put(first + index, [longDate(row.date), ...row.values.map(value)]));
  const lastDay = first + recap.rows.length - 1;
  const column = (index: number) => String.fromCharCode(66 + index);
  put(lastDay + 1, ['Total', ...recap.total.map((total, index) => (total === null ? 'No data' : { formula: `SUM(${column(index)}${first}:${column(index)}${lastDay})`, result: total }))], 'total');
  put(lastDay + 2, ['Same days last month', ...recap.compareTotal.map(value)]);
  put(lastDay + 3, ['Change', ...recap.total.map((total, index) => change(total, recap.compareTotal[index]))]);

  let at = lastDay + 5;
  band(at, 'KYC Rejection (period total)', 4);
  put(at + 1, ['Rejection Reason', 'This period', 'Same days last month', 'Change'], 'head');
  REJECTION_REASONS.forEach((reason, index) => put(at + 2 + index, [reason.toUpperCase(), value(recap.rejections?.[index]), value(recap.compareRejections?.[index]), change(recap.rejections?.[index], recap.compareRejections?.[index])]));
  at += 2 + REJECTION_REASONS.length;
  sheet.mergeCells(at, 1, at, width);
  Object.assign(sheet.getCell(at, 1), { value: `Note: ${REJECTION_NOTE}`, alignment: { wrapText: true } });
  sheet.getRow(at).height = 30;

  at += 2;
  band(at, 'Overnight KYC Submissions (period total, WIB)', 7);
  put(at + 1, ['Hours', 'Auto', 'Manual', 'Total', 'Last month Auto', 'Manual', 'Total'], 'head');
  const hours = (recap.hours ?? recap.compareHours ?? []).map(row => row.hour);
  const cells = (row: { auto: number; manual: number } | undefined) => (row ? [row.auto, row.manual, row.auto + row.manual] : ['No data', '', '']);
  hours.forEach((hour, index) => put(at + 2 + index, [hourLabel(hour), ...cells(recap.hours?.[index]), ...cells(recap.compareHours?.[index])]));
  const sum = (list: OnboardingRecap['hours']) => (list ? list.reduce((acc, row) => ({ auto: acc.auto + row.auto, manual: acc.manual + row.manual }), { auto: 0, manual: 0 }) : undefined);
  put(at + 2 + hours.length, ['Total', ...cells(sum(recap.hours)), ...cells(sum(recap.compareHours))], 'total');
}
