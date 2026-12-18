/** Monthly "SLA Report Settlement" workbook: one sheet per day, same layout as the team's file. */
import ExcelJS from 'exceljs';
import type { SettlementRecap } from './daily-recap';
import { RECON_NOTE, SHIFTS, closingBalance, parseManual, sumShifts, totalDeposit, totalWithdrawal, type PerShift, type SettlementDailyData } from './daily';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const TEAL = 'FF1A8A96';
const SOFT = 'FFE6F7F9';
const MONEY = '#,##0.00';
const COUNT = '#,##0';

export const sheetDay = (date: string) => `${Number(date.slice(8, 10))} ${MONTHS[Number(date.slice(5, 7)) - 1]}`;
export const settlementMonthFileName = (month: string) => `SLA-Report-Settlement-${month}.xlsx`;

export const settlementExportFileName = (fileKey: string) => `SLA-Report-Settlement-${fileKey}.xlsx`;

/** One sheet per day; with `summary`, a Summary sheet of the recap comes first (weekly and monthly exports). */
export async function buildSettlementMonthWorkbook(days: Array<{ data: SettlementDailyData; fields: Record<string, string> }>, summary?: { recap: SettlementRecap; label: string }): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'MarketingOS';
  if (summary && days.length) addSummary(workbook, summary.recap, summary.label);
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

function addSummary(workbook: ExcelJS.Workbook, recap: SettlementRecap, label: string) {
  const sheet = workbook.addWorksheet('Summary', { views: [{ showGridLines: false, state: 'frozen', ySplit: 4 }], pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  const heads = ['DATE', 'DEPOSIT (HIT)', 'WITHDRAWAL (HIT)', 'REFUND (HIT)', 'ERROR', 'DEPOSIT TIME', 'WITHDRAWAL TIME', 'OPENING BANK BALANCE', 'TOTAL DEPOSIT', 'TOTAL WITHDRAWAL', 'ADJUSTMENT / BANK CHARGES', 'RECONCILIATION DIFFERENCE', 'CLOSING BANK BALANCE', 'SOURCE'];
  sheet.columns = [14, 13, 15, 12, 9, 13, 15, 22, 20, 20, 20, 20, 22, 30].map(width => ({ width }));
  const border: Partial<ExcelJS.Borders> = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
  sheet.mergeCells(1, 1, 1, heads.length);
  Object.assign(sheet.getCell(1, 1), { value: `SETTLEMENT - PERFORMANCE RECAP · ${label.toUpperCase()}`, font: { bold: true, color: { argb: 'FFFFFFFF' } }, alignment: { horizontal: 'left', indent: 1 }, fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: TEAL } } });
  sheet.getCell('A2').value = 'Report day 06:00–06:00 WIB. Daily detail per shift is on the sheets after this one.';
  heads.forEach((text, index) => Object.assign(sheet.getCell(4, index + 1), { value: text, border, font: { bold: true }, alignment: { horizontal: 'center', vertical: 'middle', wrapText: true }, fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: SOFT } } }));
  sheet.getRow(4).height = 30;
  const time = (seconds: number | null) => (seconds === null ? 'No data' : Math.round(seconds) / 86_400);
  const first = 5;
  const lastDay = first + recap.rows.length - 1;
  const put = (row: number, values: ExcelJS.CellValue[], bold = false) => values.forEach((value, index) => {
    const cell = sheet.getCell(row, index + 1);
    const format = index === 0 || index === 13 ? undefined : index <= 4 ? COUNT : index <= 6 ? 'hh:mm:ss' : MONEY;
    Object.assign(cell, { value, border, alignment: { horizontal: index === 0 || index === 13 ? 'left' : 'right', wrapText: index === 13 }, ...(format ? { numFmt: format } : {}), ...(bold ? { font: { bold: true }, fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: SOFT } } } : {}) });
  });
  recap.rows.forEach((row, index) => {
    const source = [row.depositFromCrm ? 'deposit' : '', row.withdrawalFromCrm ? 'withdrawal' : ''].filter(Boolean);
    put(first + index, [
      `${sheetDay(row.date)} ${row.date.slice(0, 4)}`, row.depositHits ?? 'No data', row.withdrawalHits ?? 'No data', row.refunds, row.errors,
      time(row.depositSeconds), time(row.withdrawalSeconds), row.opening ?? 'Not entered', row.deposit ?? 'No data', row.withdrawal ?? 'No data',
      row.adjustment, row.recon, row.closing ?? '–', source.length ? `CRM total for ${source.join(' and ')}` : 'Bank mutation',
    ]);
  });
  const t = recap.total;
  const sumOf = (col: string, result: number | null) => (result === null ? 'No data' : { formula: `SUM(${col}${first}:${col}${lastDay})`, result });
  put(lastDay + 1, [
    'TOTAL', sumOf('B', t.depositHits), sumOf('C', t.withdrawalHits), sumOf('D', t.refunds), sumOf('E', t.errors),
    time(t.depositSeconds), time(t.withdrawalSeconds), t.opening ?? 'Not entered', sumOf('I', t.deposit), sumOf('J', t.withdrawal),
    sumOf('K', t.adjustment), sumOf('L', t.recon), t.closing ?? '–', 'Opening = first day, closing = last day',
  ], true);
  sheet.getCell(lastDay + 3, 1).value = 'Total times are averages over every timed transaction in the period. "CRM total" means no bank mutation was entered for that day.';
  sheet.getCell(lastDay + 4, 1).value = `Reconciliation difference: ${RECON_NOTE}`;
}
