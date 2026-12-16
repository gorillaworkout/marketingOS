/**
 * Settlement internal daily performance PDF, laid out like the team's "SLA Report Settlement"
 * sheet. The rules (shifts, hits, times, closing balance) live in daily.ts.
 */
import { createReportPdf } from '@/lib/report-pdf';
import { addDays } from '@/lib/monthly-report/periods';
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
