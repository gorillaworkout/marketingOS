import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import ExcelJS from 'exceljs';
import { exportRange, rangeCutNote } from '../src/lib/report-export-period';
import { onboardingRecap } from '../src/lib/monthly-report/daily-recap';
import { overnightRows, type OnboardingDay } from '../src/lib/monthly-report/daily-sheet';
import { renderOnboardingRecapPdf } from '../src/lib/monthly-report/daily-pdf';
import { buildOnboardingMonthWorkbook } from '../src/lib/monthly-report/daily-xlsx';
import { buildSettlementDaily, parseManual } from '../src/lib/settlement/daily';
import { settlementRecap } from '../src/lib/settlement/daily-recap';
import { renderSettlementRecapPdf } from '../src/lib/settlement/daily-pdf';
import { buildSettlementMonthWorkbook } from '../src/lib/settlement/daily-xlsx';
import type { CrmTransaction } from '../src/lib/settlement/types';

const OUT = process.env.PDF_OUT_DIR;
const readBack = async (buffer: Buffer) => { const workbook = new ExcelJS.Workbook(); await workbook.xlsx.load(buffer as never); return workbook; };

test('export ranges: a week runs Monday to Sunday and week and month stop at today', () => {
  assert.deepEqual(exportRange('day', '2026-12-10', '2026-12-17'), { period: 'day', from: '2026-12-10', to: '2026-12-10', end: '2026-12-10', label: '10 Dec 2026', fileKey: '2026-12-10' });
  const week = exportRange('week', '2026-12-10', '2026-12-17')!;
  assert.deepEqual([week.from, week.to, week.label, week.fileKey], ['2026-12-07', '2026-12-13', 'Week 7 Dec 2026 – 13 Dec 2026', 'week-2026-12-07']);
  // A Sunday belongs to the week that started on the Monday before it.
  assert.equal(exportRange('week', '2026-12-13', '2026-12-17')!.from, '2026-12-07');
  const thisWeek = exportRange('week', '2026-12-16', '2026-12-17')!;
  assert.deepEqual([thisWeek.from, thisWeek.to, thisWeek.end], ['2026-12-14', '2026-12-17', '2026-12-20']);
  assert.match(rangeCutNote(thisWeek), /Up to 17 Dec 2026/);
  const month = exportRange('month', '2026-11-03', '2026-12-17')!;
  assert.deepEqual([month.from, month.to, month.label, month.fileKey, rangeCutNote(month)], ['2026-11-01', '2026-11-30', 'November 2026', '2026-11', '']);
  assert.equal(exportRange('month', '2026-12-10', '2026-12-17')!.to, '2026-12-17');
  assert.equal(exportRange('month', '2027-02-10', '2027-03-17')!.end, '2027-02-28');
  assert.equal(exportRange('day', '2026-12-18', '2026-12-17'), null);
});

const tx = (direction: 'deposit' | 'withdrawal', requestedAt: string, seconds: number, amountUsd: number): CrmTransaction => ({
  direction, reference: `${requestedAt}-${seconds}`, accountNo: 'T1', requestedAt, completedAt: new Date(Date.parse(requestedAt) + seconds * 1000).toISOString(),
  status: 'Successful', amountUsd, rate: 10000,
} as CrmTransaction);

test('settlement recap adds the days up, weights the times and runs opening to closing', async () => {
  const deposits = [
    tx('deposit', '2026-12-07T02:00:00Z', 100, 10), tx('deposit', '2026-12-07T03:00:00Z', 200, 10),
    tx('deposit', '2026-12-08T02:00:00Z', 400, 20),
  ];
  const withdrawals = [tx('withdrawal', '2026-12-07T04:00:00Z', 600, 5)];
  const through = { deposit: '2026-12-08', withdrawal: '2026-12-08' };
  const day1 = buildSettlementDaily('2026-12-07', deposits, withdrawals, through);
  const day2 = buildSettlementDaily('2026-12-08', deposits, withdrawals, through);
  const day3 = buildSettlementDaily('2026-12-09', deposits, withdrawals, through);
  const days: Array<{ data: typeof day1; fields: Record<string, string> }> = [
    { data: day1, fields: { opening: '1000000', bdep_s1: '500000', ref_s1: '2', adj_s1: '1000' } },
    { data: day2, fields: { ref_s2: '1', recon_s1: '50' } },
    { data: day3, fields: {} },
  ];
  const recap = settlementRecap(days.map(({ data, fields }) => ({ data, manual: parseManual(fields) })));
  assert.equal(recap.rows.length, 3);
  assert.deepEqual([recap.total.depositHits, recap.total.withdrawalHits, recap.total.refunds, recap.total.errors], [3, 1, 3, 0]);
  // (100 + 200 + 400) / 3 timed deposits, not the mean of the daily averages (150 and 400).
  assert.equal(Math.round(recap.total.depositSeconds!), 233);
  assert.equal(recap.total.withdrawalSeconds, 600);
  // Day 1: bank deposit entered; day 2: CRM 20 USD x 10,000; day 3 has no CRM data, so no amount.
  assert.deepEqual([recap.rows[0].deposit, recap.rows[0].depositFromCrm, recap.rows[1].deposit, recap.rows[1].depositFromCrm, recap.rows[2].deposit], [500000, false, 200000, true, null]);
  assert.equal(recap.total.deposit, 700000);
  assert.equal(recap.total.withdrawal, 50000);
  assert.equal(recap.rows[0].closing, 1000000 + 500000 - 50000 - 1000);
  assert.equal(recap.total.opening, 1000000);
  assert.equal(recap.total.closing, null);

  const pdf = await renderSettlementRecapPdf(recap, { label: 'Week 7 Dec 2026 – 13 Dec 2026', from: '2026-12-07', to: '2026-12-09' });
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  const xlsx = await buildSettlementMonthWorkbook(days, { recap, label: 'Week 7 Dec 2026 – 13 Dec 2026' });
  const workbook = await readBack(xlsx);
  assert.deepEqual(workbook.worksheets.map(sheet => sheet.name), ['Summary', '7 Dec', '8 Dec', '9 Dec']);
  const summary = workbook.getWorksheet('Summary')!;
  assert.equal(summary.getCell('A8').value, 'TOTAL');
  assert.deepEqual((summary.getCell('B8').value as { formula: string; result: number }), { formula: 'SUM(B5:B7)', result: 3 });
  assert.equal((summary.getCell('I8').value as { result: number }).result, 700000);
  assert.equal(summary.getCell('N6').value, 'CRM total for deposit and withdrawal');
  if (OUT) { writeFileSync(`${OUT}/settlement-week.pdf`, pdf); writeFileSync(`${OUT}/settlement-week.xlsx`, xlsx); }
});

const onboardingDay = (date: string, values: number[] | null, rejections: number[] | null, auto = 0): OnboardingDay => ({
  date,
  performance: values
    ? { registrations: values[0], kycRejected: values[1], manualKycApproved: values[2], firstAccount: values[3], additionalAccount: values[4], realAccountApproved: values[5], ftd: values[6] }
    : { registrations: null, kycRejected: 0, manualKycApproved: 0, firstAccount: 0, additionalAccount: 0, realAccountApproved: 0, ftd: null },
  rejections,
  hours: rejections ? overnightRows([{ hour: 1, method: 'Auto', count: auto }, { hour: 1, method: 'Manual', count: 1 }]) : null,
});

test('onboarding recap totals the days and the same days last month, skipping days without data', async () => {
  const reasons = (n: number) => [n, 0, n, 0, 0, 0, 0, 0, 0, 0, 0, 1];
  const reports = [
    { current: onboardingDay('2026-12-07', [100, 30, 5, 20, 4, 29, 10], reasons(3), 2), compare: onboardingDay('2026-11-07', [80, 20, 4, 15, 3, 22, 8], reasons(1), 1) },
    { current: onboardingDay('2026-12-08', [120, 35, 6, 25, 5, 36, 12], reasons(4), 3), compare: onboardingDay('2026-11-08', null, null) },
  ];
  const recap = onboardingRecap(reports);
  assert.deepEqual(recap.total, [220, 65, 11, 45, 9, 65, 22]);
  assert.deepEqual(recap.compareTotal, [80, 20, 4, 15, 3, 22, 8]);
  assert.deepEqual(recap.rejections, [7, 0, 7, 0, 0, 0, 0, 0, 0, 0, 0, 2]);
  assert.deepEqual(recap.compareRejections, reasons(1));
  assert.deepEqual(recap.hours!.find(row => row.hour === 1), { hour: 1, auto: 5, manual: 2 });
  assert.deepEqual(recap.compareHours!.find(row => row.hour === 1), { hour: 1, auto: 1, manual: 1 });
  // No upload at all: the total is "No data", not zero.
  assert.deepEqual(onboardingRecap([{ current: onboardingDay('2026-12-09', null, null), compare: onboardingDay('2026-11-09', null, null) }]).total[0], null);

  const pdf = await renderOnboardingRecapPdf(recap, { label: 'Week 7 Dec 2026 – 13 Dec 2026' });
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  const xlsx = await buildOnboardingMonthWorkbook(reports, { recap, label: 'Week 7 Dec 2026 – 13 Dec 2026' });
  const workbook = await readBack(xlsx);
  assert.equal(workbook.worksheets[0].name, 'Summary');
  assert.equal(workbook.worksheets.length, 3);
  const summary = workbook.getWorksheet('Summary')!;
  assert.equal(summary.getCell('A8').value, 'Total');
  assert.deepEqual(summary.getCell('B8').value, { formula: 'SUM(B6:B7)', result: 220 });
  assert.equal(summary.getCell('B10').value, 140);
  if (OUT) { writeFileSync(`${OUT}/onboarding-week.pdf`, pdf); writeFileSync(`${OUT}/onboarding-week.xlsx`, xlsx); }
});
