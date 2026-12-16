import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import ExcelJS from 'exceljs';
import { REJECTION_REASONS, countRejectionReasons, overnightRows, performanceRows, sameDayPreviousMonth, topRejections, type OnboardingDay } from '../src/lib/monthly-report/daily-sheet';
import { renderDailyOnboardingPdf } from '../src/lib/monthly-report/daily-pdf';
import { buildOnboardingMonthWorkbook } from '../src/lib/monthly-report/daily-xlsx';
import { buildSettlementDaily, cleanFields, closingBalance, dailyWindow, hms, parseAmount, parseManual, shiftOf } from '../src/lib/settlement/daily';
import { renderSettlementDailyPdf } from '../src/lib/settlement/daily-pdf';
import { buildSettlementMonthWorkbook } from '../src/lib/settlement/daily-xlsx';
import type { CrmTransaction } from '../src/lib/settlement/types';

const OUT = process.env.PDF_OUT_DIR;
const readBack = async (buffer: Buffer) => { const workbook = new ExcelJS.Workbook(); await workbook.xlsx.load(buffer as never); return workbook; };

test('same day previous month clamps to the month end', () => {
  assert.equal(sameDayPreviousMonth('2026-12-01'), '2026-11-01');
  assert.equal(sameDayPreviousMonth('2026-03-31'), '2026-02-28');
  assert.equal(sameDayPreviousMonth('2026-01-15'), '2025-12-15');
});

// Figures of the team's "1 DEC" sheet.
const day = (date: string, values: number[], rejections: number[] | null, hours: OnboardingDay['hours']): OnboardingDay => ({
  date, rejections, hours,
  performance: { registrations: values[0], kycRejected: values[1], manualKycApproved: values[2], firstAccount: values[3], additionalAccount: values[4], realAccountApproved: values[5], ftd: values[6] },
});
const current = day('2026-12-01', [1222, 354, 56, 305, 56, 417, 132], [138, 26, 166, 221, 221, 68, 3, 0, 17, 2, 30, 6], overnightRows([
  ...[16, 8, 8, 7, 4, 4, 6, 3, 12].map((count, index) => ({ hour: (index + 23) % 24, method: 'Auto', count })),
  ...[0, 10, 7, 7, 2, 4, 3, 1, 13].map((count, index) => ({ hour: (index + 23) % 24, method: 'Manual', count })),
]));
const compare = day('2026-11-01', [426, 119, 0, 7, 13, 20, 10], null, null);

test('onboarding sheet rows: auto approved is the first accounts, so the parts add up', async () => {
  assert.deepEqual(performanceRows(current).map(row => row.value), [1222, 354, 56, 305, 56, 417, 132]);
  const p = current.performance;
  assert.equal(p.manualKycApproved + p.firstAccount + p.additionalAccount, p.realAccountApproved);
  assert.deepEqual(current.hours?.[0], { hour: 23, auto: 16, manual: 0 });
  assert.deepEqual(current.hours?.[8], { hour: 7, auto: 12, manual: 13 });
  assert.deepEqual(topRejections(current).map(row => row.count), [221, 221, 166]);
  const pdf = await renderDailyOnboardingPdf({ current, compare });
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  const xlsx = await buildOnboardingMonthWorkbook([{ current, compare }]);
  const sheet = (await readBack(xlsx)).getWorksheet('1 DEC')!;
  assert.equal(sheet.getCell('B9').value, 305);
  assert.equal(sheet.getCell('B18').value, 138);
  assert.equal(sheet.getCell('D18').value, 'No data');
  assert.equal((sheet.getCell('F36').value as { result: number }).result, 115); // 68 auto + 47 manual
  if (OUT) { writeFileSync(`${OUT}/Daily-Onboarding-Report-2026-12-01.pdf`, pdf); writeFileSync(`${OUT}/Daily-Onboarding-Report-2026-12.xlsx`, xlsx); }
});

test('a day without any upload shows no data instead of zero', () => {
  const empty = { ...current, performance: { ...current.performance, registrations: null, ftd: null } };
  assert.ok(performanceRows(empty).every(row => row.value === null));
});

test('rejection reasons count every keyword in a remark; unmatched remarks are Others', () => {
  const counts = countRejectionReasons([
    '1. MOHON LENGKAPI INFORMASI DATA DIRI - ALAMAT TEMPAT TINGGAL SESUAI DENGAN KTP ANDA\n2. Mohon lengkapi informasi kontak darurat (contact person)',
    'AKUN DEMO BELUM DITRANSAKSIKAN',
    'ANDA SUDAH PERNAH MENDAFTAR',
    'hubungi CS',
  ]);
  const of = (label: string) => counts[REJECTION_REASONS.indexOf(label)];
  assert.deepEqual([of('KTP'), of('Personal information'), of('Contact person information'), of('Demo account'), of('Duplicate account information'), of('Others')], [1, 1, 1, 1, 1, 1]);
  assert.equal(of('Employment information'), 0);
});

const tx = (direction: 'deposit' | 'withdrawal', requestedAt: string, completedAt: string | null, amountUsd: number, status = 'Successful', rate: 1 | 10000 = 10000): CrmTransaction => ({
  direction, reference: requestedAt, ticket: null, accountNo: '1', uid: null, fundingMethod: 'Bank', requestedAt, completedAt, status,
  amountUsd, transferAmount: null, transferCurrency: null, rate, channel: null, paymentMethod: null, gatewayReference: null,
});

test('settlement shifts change at 15:00 and 23:00 WIB inside the 06:00–06:00 window', () => {
  const window = dailyWindow('2026-12-01');
  assert.equal(window.start, '2026-11-30T23:00:00.000Z');
  assert.equal(shiftOf('2026-11-30T23:00:00.000Z', window), 's1'); // 06:00 WIB
  assert.equal(shiftOf('2026-12-01T07:59:59.000Z', window), 's1'); // 14:59 WIB
  assert.equal(shiftOf('2026-12-01T08:00:00.000Z', window), 's2'); // 15:00 WIB
  assert.equal(shiftOf('2026-12-01T15:59:59.000Z', window), 's2'); // 22:59 WIB
  assert.equal(shiftOf('2026-12-01T16:00:00.000Z', window), 's3'); // 23:00 WIB
  assert.equal(shiftOf('2026-12-01T22:59:59.000Z', window), 's3'); // 05:59 WIB next day
  assert.equal(shiftOf('2026-12-01T23:00:00.000Z', window), null);
  assert.equal(hms(229), '00:03:49');
});

const deposits = [
  tx('deposit', '2026-12-01T01:00:00.000Z', '2026-12-01T01:04:00.000Z', 100),
  tx('deposit', '2026-12-01T09:00:00.000Z', '2026-12-01T09:02:00.000Z', 50),
  tx('deposit', '2026-12-01T09:00:00.000Z', '2026-12-01T09:02:00.000Z', 999, 'Unsuccessful'),
  tx('deposit', '2026-12-01T16:30:00.000Z', '2026-12-01T16:36:00.000Z', 20, 'Successful', 1),
];
const withdrawals = [
  tx('withdrawal', '2026-11-30T10:00:00.000Z', '2026-12-01T00:00:00.000Z', 30), // requested the day before: amount counts, hit and time do not
  tx('withdrawal', '2026-12-01T03:00:00.000Z', '2026-12-01T03:10:00.000Z', 10),
];

test('deposits left over from an earlier day do not count in the average time', () => {
  const leftover = tx('deposit', '2026-11-29T10:00:00.000Z', '2026-12-01T01:00:00.000Z', 10);
  const data = buildSettlementDaily('2026-12-01', [...deposits, leftover], withdrawals);
  assert.equal(data.avgSeconds.deposit, 240);
  assert.equal(data.deposit.idr.s1, 1_100_000);
});

test('settlement hits count every request by request time; times skip the overnight queue', () => {
  const data = buildSettlementDaily('2026-12-01', deposits, withdrawals);
  assert.deepEqual(data.deposit.hits, { s1: 1, s2: 2, s3: 1 });
  assert.deepEqual(data.deposit.idr, { s1: 1_000_000, s2: 500_000, s3: 0 });
  assert.deepEqual(data.deposit.usd, { s1: 0, s2: 0, s3: 20 });
  assert.deepEqual(data.withdrawal.hits, { s1: 1, s2: 0, s3: 0 });
  assert.deepEqual(data.withdrawal.idr, { s1: 400_000, s2: 0, s3: 0 });
  assert.deepEqual(data.avgSeconds, { deposit: 240, withdrawal: 600 });
});

test('settlement amounts accept English and Indonesian grouping and reject anything unclear', () => {
  for (const [text, value] of [['1,234,567,890.12', 1234567890.12], ['1.234.567.890,12', 1234567890.12], [' Rp20,000,500.00 ', 20000500], ['484.300', 484300], ['1234567', 1234567], ['12.5', 12.5], ['-1,000', -1000], [484300, 484300]] as const) assert.equal(parseAmount(text), value);
  assert.equal(parseAmount(' '), null);
  for (const text of ['12,34,5', '2.5 bio', '1.234.56']) assert.ok(Number.isNaN(parseAmount(text)), text);
  assert.match(cleanFields({ bdep_s2: '2.5 bio' }).error ?? '', /Total deposit, shift 2/);
  assert.match(cleanFields({ ref_s1: '1.5' }).error ?? '', /whole number/);
  assert.deepEqual(cleanFields({ opening: '1.000.000', unknown: 'x', notes: ' ' }).fields, { opening: '1000000' });
});

test('closing balance leaves out the reconciliation difference, and exports render', async () => {
  const fields = cleanFields({
    opening: '1,000,000,000.50', bdep_s1: '300000000', bdep_s2: '200000000', bdep_s3: '50000000', bwd_s1: '250000000', bwd_s2: '150000000',
    adj_s1: '500000', adj_s2: '180000', recon_s1: '3000000', ref_s1: '11', ref_s2: '12', ref_s3: '3', wdNote: 'incl. KBI Depo 2.5 bio', preparedBy: 'Shift PIC',
  }).fields;
  const data = buildSettlementDaily('2026-12-01', deposits, withdrawals);
  const manual = parseManual(fields);
  assert.equal(closingBalance(data, manual), 1149320000.5);
  // Without bank totals the CRM amounts are used; without CRM data there is no closing balance to show.
  assert.equal(closingBalance(data, parseManual({ opening: '1000000' })), 1_000_000 + 1_500_000 - 400_000);
  assert.equal(closingBalance(buildSettlementDaily('2026-12-01', [], []), parseManual({ opening: '1000000' })), null);
  assert.equal(closingBalance(data, parseManual({})), null);
  const pdf = await renderSettlementDailyPdf(data, manual);
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  const xlsx = await buildSettlementMonthWorkbook([{ data, fields }]);
  const sheet = (await readBack(xlsx)).getWorksheet('1 Dec')!;
  assert.equal((sheet.getCell('B26').value as { result: number }).result, 1149320000.5);
  assert.equal((sheet.getCell('E10').value as { result: number }).result, 26);
  if (OUT) { writeFileSync(`${OUT}/SLA-Report-Settlement-2026-12-01.pdf`, pdf); writeFileSync(`${OUT}/SLA-Report-Settlement-2026-12.xlsx`, xlsx); }
});
