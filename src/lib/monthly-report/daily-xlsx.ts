/** Monthly "Daily Onboarding Report" workbook: one sheet per day, same layout as the team's file. */
import ExcelJS from 'exceljs';
import { REJECTION_NOTE, REJECTION_REASONS, hourLabel, longDate, monthTitle, performanceRows, topRejections, type OnboardingDailyReport, type OnboardingDay } from './daily-sheet';

const TEAL = 'FF1A8A96';
const SOFT = 'FFE6F7F9';

export const onboardingMonthFileName = (month: string) => `Daily-Onboarding-Report-${month}.xlsx`;

export async function buildOnboardingMonthWorkbook(reports: OnboardingDailyReport[]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'MarketingOS';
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
