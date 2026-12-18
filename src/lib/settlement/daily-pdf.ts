/**
 * Settlement internal daily performance PDF, laid out like the team's "SLA Report Settlement"
 * sheet. The rules (shifts, hits, times, closing balance) live in daily.ts.
 */
import { createReportPdf } from '@/lib/report-pdf';
import { addDays } from '@/lib/monthly-report/periods';
import type { SettlementRecap, SettlementRecapRow } from './daily-recap';
import { RECON_NOTE, SHIFTS, closingBalance, hms, sumShifts as sum, totalDeposit, totalWithdrawal, type PerShift, type SettlementDailyData, type SettlementDailyManual } from './daily';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const money = (value: number | null) => (value === null ? '–' : value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const count = (value: number) => value.toLocaleString('en-US');
const shortDate = (date: string) => `${Number(date.slice(8, 10))} ${MONTHS[Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}`;

export function settlementDailyPdfFileName(date: string): string {
  return `SLA-Report-Settlement-${date}.pdf`;
}

export async function renderSettlementDailyPdf(data: SettlementDailyData, manual: SettlementDailyManual, generatedAt = new Date()): Promise<Buffer> {
  const pdf = await createReportPdf({
    title: 'Settlement · Internal Daily Performance',
    subtitle: `Date: ${shortDate(data.date)} · Shift 1, 2 and 3 (06:00 ${shortDate(data.date)} – 06:00 ${shortDate(addDays(data.date, 1))} WIB)`,
    generatedAt,
  });
  const row = (label: string, values: PerShift | null, fmt: (value: number) => string) => (values ? [label, fmt(values.s1), fmt(values.s2), fmt(values.s3), fmt(sum(values))] : [label, '', '', '', 'No data']);
  const withNote = (cells: string[], note: string) => (note ? [...cells.slice(0, -1), `${cells[cells.length - 1]}\n${note}`] : cells);
  const numberAlign: Array<'left' | 'right'> = ['left', 'right', 'right', 'right', 'right'];

  pdf.h2('Shift Performance');
  pdf.table([
    ['KPI', ...SHIFTS.map(shift => `${shift.label}\n${shift.hours}`), 'DAILY TOTAL'],
    row('DEPOSIT (HIT)', data.hasCrm.deposit ? data.deposit.hits : null, count),
    row('WITHDRAWAL (HIT)', data.hasCrm.withdrawal ? data.withdrawal.hits : null, count),
    row('REFUND (HIT)', manual.refunds, count),
    row('ERROR', manual.errors, count),
  ], [28, 18, 18, 18, 18], { align: numberAlign });

  pdf.h2('Time Processing');
  pdf.table([
    ['Item', 'Average (HH:MM:SS)'],
    ['DEPOSIT (MINUTES)', hms(data.avgSeconds.deposit)],
    ['WITHDRAWAL (MINUTES)', hms(data.avgSeconds.withdrawal)],
  ], [50, 50], { align: ['left', 'right'] });
  if (manual.timeNote) pdf.note(`Note: ${manual.timeNote}`);

  pdf.h2('Financial Summary (IDR)');
  const closing = closingBalance(data, manual);
  pdf.table([
    ['Item', ...SHIFTS.map(shift => shift.label), 'DAILY TOTAL'],
    ['OPENING BANK BALANCE', '', '', '', manual.openingBalance === null ? 'Not entered' : money(manual.openingBalance)],
    withNote(row('TOTAL DEPOSIT', totalDeposit(data, manual), money), manual.depositNote),
    withNote(row('TOTAL WITHDRAWAL', totalWithdrawal(data, manual), money), manual.withdrawalNote),
    row('ADJUSTMENT / BANK CHARGES', manual.adjustment, money),
    row('RECONCILIATION DIFFERENCE', manual.reconDifference, money),
    ['CLOSING BANK BALANCE', '', '', '', closing === null ? 'Needs opening balance and totals' : money(closing)],
  ], [28, 18, 18, 18, 18], { align: numberAlign, emphasis: [1, 6] });
  const usdDeposit = sum(data.deposit.usd);
  const usdWithdrawal = sum(data.withdrawal.usd);
  if (usdDeposit || usdWithdrawal) pdf.note(`USD accounts (not in the IDR totals): deposit $${money(usdDeposit)}, withdrawal $${money(usdWithdrawal)}.`);
  const crmSides = [...(manual.bankDeposit ? [] : ['deposit']), ...(manual.bankWithdrawal ? [] : ['withdrawal'])];
  if (crmSides.length) pdf.note(`Bank mutation not entered for ${crmSides.join(' and ')}: the amount shown is the successful CRM total and leaves out other bank transfers.`);
  pdf.note(`Reconciliation difference: ${RECON_NOTE}`);
  pdf.note('Closing bank balance = opening + total deposit − total withdrawal − adjustment / bank charges.');
  if (manual.notes) { pdf.h2('Notes'); pdf.paragraph(manual.notes); }

  pdf.signatures([`PREPARED BY${manual.preparedBy ? `: ${manual.preparedBy}` : ' :'}`, `APPROVED BY${manual.approvedBy ? `: ${manual.approvedBy}` : ' :'}`]);
  pdf.note('Hits: every CRM request (any status) by request time in WIB, Shift 1 06:00–15:00, Shift 2 15:00–23:00, Shift 3 23:00–06:00. Deposit time: successful deposits requested in the report day. Withdrawal time: successful withdrawals completed on the day they were requested. Refunds, errors and bank figures are entered by the team.');
  return pdf.finish();
}

export function settlementRecapPdfFileName(fileKey: string): string {
  return `SLA-Report-Settlement-${fileKey}.pdf`;
}

/** Weekly or monthly recap: one row per report day and a total, from settlementRecap(). */
export async function renderSettlementRecapPdf(recap: SettlementRecap, title: { label: string; from: string; to: string; cutNote?: string }, generatedAt = new Date()): Promise<Buffer> {
  const pdf = await createReportPdf({
    title: 'Settlement · Performance Recap',
    subtitle: `${title.label} · ${recap.rows.length} report day${recap.rows.length === 1 ? '' : 's'} (06:00–06:00 WIB)`,
    generatedAt,
  });
  if (title.cutNote) pdf.note(title.cutNote);
  if (!recap.rows.length) {
    pdf.paragraph('No report days in this period yet.');
    return pdf.finish();
  }
  const label = (row: SettlementRecapRow) => (row.date === 'Total' ? 'TOTAL' : shortDate(row.date));
  const hits = (value: number | null) => (value === null ? 'No data' : count(value));
  const time = (value: number | null) => hms(value);
  const amount = (value: number | null, fromCrm: boolean) => (value === null ? 'No data' : `${money(value)}${fromCrm ? ' *' : ''}`);
  const all = [...recap.rows, recap.total];
  const last = all.length;

  pdf.h2('Shift Performance and Time Processing');
  pdf.table([
    ['Date', 'DEPOSIT (HIT)', 'WITHDRAWAL (HIT)', 'REFUND (HIT)', 'ERROR', 'DEPOSIT TIME', 'WITHDRAWAL TIME'],
    ...all.map(row => [label(row), hits(row.depositHits), hits(row.withdrawalHits), count(row.refunds), count(row.errors), time(row.depositSeconds), time(row.withdrawalSeconds)]),
  ], [18, 14, 14, 12, 10, 16, 16], { align: ['left', 'right', 'right', 'right', 'right', 'right', 'right'], emphasis: [last], fontSize: 8 });
  pdf.note('Total times are averages over every timed transaction in the period, not an average of the daily averages.');

  pdf.h2('Financial Summary (IDR)');
  pdf.table([
    ['Date', 'OPENING', 'TOTAL DEPOSIT', 'TOTAL WITHDRAWAL', 'ADJ. / CHARGES', 'RECON. DIFF.', 'CLOSING'],
    ...all.map((row, index) => [
      label(row),
      row.opening === null ? '–' : money(row.opening),
      amount(row.deposit, index < recap.rows.length && row.depositFromCrm),
      amount(row.withdrawal, index < recap.rows.length && row.withdrawalFromCrm),
      money(row.adjustment), money(row.recon),
      row.closing === null ? '–' : money(row.closing),
    ]),
  ], [12, 16, 16, 16, 13, 12, 16], { align: ['left', 'right', 'right', 'right', 'right', 'right', 'right'], emphasis: [last], fontSize: 7.5 });
  if (recap.rows.some(row => row.depositFromCrm || row.withdrawalFromCrm)) pdf.note('* Bank mutation not entered for that day: the amount is the successful CRM total and leaves out other bank transfers.');
  pdf.note('Total opening is the first day\'s opening balance and total closing is the last day\'s closing balance; "–" means the opening balance was not entered.');
  pdf.note(`Reconciliation difference: ${RECON_NOTE}`);
  pdf.note('Daily detail per shift is in the Excel export, one sheet per day.');
  return pdf.finish();
}
