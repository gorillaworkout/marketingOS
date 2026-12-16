/** Monthly "SLA Report Settlement" workbook: one sheet per day, same layout as the team's file. */
import ExcelJS from 'exceljs';
import { RECON_NOTE, SHIFTS, closingBalance, parseManual, sumShifts, totalDeposit, totalWithdrawal, type PerShift, type SettlementDailyData } from './daily';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const TEAL = 'FF1A8A96';
const SOFT = 'FFE6F7F9';
const MONEY = '#,##0.00';
const COUNT = '#,##0';

export const sheetDay = (date: string) => `${Number(date.slice(8, 10))} ${MONTHS[Number(date.slice(5, 7)) - 1]}`;
export const settlementMonthFileName = (month: string) => `SLA-Report-Settlement-${month}.xlsx`;

export async function buildSettlementMonthWorkbook(days: Array<{ data: SettlementDailyData; fields: Record<string, string> }>): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'MarketingOS';
  for (const { data, fields } of days) addSheet(workbook, data, fields);
  if (!days.length) workbook.addWorksheet('No data').getCell('A1').value = 'No report days in this month yet.';
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function addSheet(workbook: ExcelJS.Workbook, data: SettlementDailyData, fields: Record<string, string>) {
  const manual = parseManual(fields);
  const sheet = workbook.addWorksheet(sheetDay(data.date), { views: [{ showGridLines: false }], pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 1 } });
  sheet.columns = [{ width: 34 }, { width: 22 }, { width: 22 }, { width: 22 }, { width: 24 }, { width: 48 }];
  const border: Partial<ExcelJS.Borders> = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
  const boxed = (row: number) => { for (let col = 1; col <= 5; col += 1) sheet.getCell(row, col).border = border; };
  const title = (row: number, text: string) => {
    sheet.mergeCells(row, 1, row, 5);
    Object.assign(sheet.getCell(row, 1), { value: text, font: { bold: true, color: { argb: 'FFFFFFFF' } }, alignment: { horizontal: 'center' }, fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: TEAL } } });
  };
  const header = (row: number) => { for (let col = 1; col <= 5; col += 1) Object.assign(sheet.getCell(row, col), { font: { bold: true }, alignment: { horizontal: 'center', vertical: 'middle' }, fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: SOFT } } }); boxed(row); };
  const shiftRow = (row: number, label: string, values: PerShift | null, format: string, note = '') => {
    sheet.getCell(row, 1).value = label;
    if (values) {
      SHIFTS.forEach((shift, index) => { sheet.getCell(row, index + 2).value = values[shift.key]; });
      sheet.getCell(row, 5).value = { formula: `SUM(B${row}:D${row})`, result: sumShifts(values) };
    } else sheet.getCell(row, 5).value = 'No data';
    for (let col = 2; col <= 5; col += 1) Object.assign(sheet.getCell(row, col), { numFmt: format, alignment: { horizontal: 'right' } });
    if (note) Object.assign(sheet.getCell(row, 6), { value: note, alignment: { wrapText: true, vertical: 'top' } });
    boxed(row);
  };
  const wide = (row: number, label: string, value: ExcelJS.CellValue, format?: string) => {
    sheet.getCell(row, 1).value = label;
    sheet.mergeCells(row, 2, row, 5);
    Object.assign(sheet.getCell(row, 2), { value, alignment: { horizontal: 'center', wrapText: true }, ...(format ? { numFmt: format } : {}) });
    boxed(row);
  };

  title(1, 'SETTLEMENT - INTERNAL DAILY PERFORMANCE REPORT');
  sheet.getCell('A2').value = 'DATE :'; sheet.getCell('B2').value = `${sheetDay(data.date)} ${data.date.slice(0, 4)}`;
  sheet.getCell('A3').value = 'SHIFT :'; sheet.getCell('B3').value = '1,2 AND 3';

  title(5, 'SHIFT PERFORMANCE');
  ['KPI', ...SHIFTS.map(shift => shift.label), 'DAILY TOTAL'].forEach((text, index) => { sheet.getCell(6, index + 1).value = text; });
  SHIFTS.forEach((shift, index) => { sheet.getCell(7, index + 2).value = shift.hours; });
  header(6); header(7);
  sheet.mergeCells('A6:A7'); sheet.mergeCells('E6:E7');
  shiftRow(8, 'DEPOSIT (HIT)', data.hasCrm.deposit ? data.deposit.hits : null, COUNT);
  shiftRow(9, 'WITHDRAWAL (HIT)', data.hasCrm.withdrawal ? data.withdrawal.hits : null, COUNT);
  shiftRow(10, 'REFUND (HIT)', manual.refunds, COUNT);
  shiftRow(11, 'ERROR', manual.errors, COUNT);
  sheet.getCell('A12').value = 'SIGNATURE OF SHIFT PIC'; boxed(12); sheet.getRow(12).height = 36;

  title(14, 'TIME PROCESSING');
  wide(15, 'Item', 'Average (HH:MM:SS)');
  const time = (seconds: number | null) => (seconds === null ? 'No data' : Math.round(seconds) / 86_400);
  wide(16, 'DEPOSIT (MINUTES)', time(data.avgSeconds.deposit), 'hh:mm:ss');
  wide(17, 'WITHDRAWAL (MINUTES)', time(data.avgSeconds.withdrawal), 'hh:mm:ss');
  if (manual.timeNote) Object.assign(sheet.getCell('F16'), { value: manual.timeNote, alignment: { wrapText: true, vertical: 'top' } });

  title(19, 'FINANCIAL SUMMARY (IDR)');
  ['Item', ...SHIFTS.map(shift => shift.label), 'DAILY TOTAL'].forEach((text, index) => { sheet.getCell(20, index + 1).value = text; });
  header(20);
  const source = (entered: boolean, note: string) => [note, entered ? '' : 'CRM total; bank mutation not entered'].filter(Boolean).join('\n');
  wide(21, 'OPENING BANK BALANCE', manual.openingBalance ?? 'Not entered', MONEY);
  shiftRow(22, 'TOTAL DEPOSIT', totalDeposit(data, manual), MONEY, source(!!manual.bankDeposit, manual.depositNote));
  shiftRow(23, 'TOTAL WITHDRAWAL', totalWithdrawal(data, manual), MONEY, source(!!manual.bankWithdrawal, manual.withdrawalNote));
  shiftRow(24, 'ADJUSTMENT / BANK CHARGES', manual.adjustment, MONEY);
  shiftRow(25, 'RECONCILIATION DIFFERENCE', manual.reconDifference, MONEY);
  const closing = closingBalance(data, manual);
  wide(26, 'CLOSING BANK BALANCE', closing === null ? 'Needs opening balance and totals' : { formula: 'B21+E22-E23-E24', result: closing }, MONEY);
  for (const row of [21, 26]) for (const col of [1, 2]) sheet.getCell(row, col).font = { bold: true };
  wide(28, 'RECONCILIATION DIFFERENCE :', RECON_NOTE);
  sheet.getRow(28).height = 32;
  if (manual.notes) { wide(29, 'NOTES :', manual.notes); sheet.getRow(29).height = 48; }
  sheet.getCell('B31').value = `PREPARED BY : ${manual.preparedBy}`;
  sheet.getCell('D31').value = `APPROVED BY : ${manual.approvedBy}`;
}
