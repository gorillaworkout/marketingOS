import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import type { OnboardingReport } from '../src/lib/monthly-report/metrics';
import { overnightRows, performanceRows, rejectionRows, renderDailyOnboardingPdf, sameDayPreviousMonth } from '../src/lib/monthly-report/daily-pdf';
import { buildSettlementDaily, closingBalance, dailyWindow, hms, parseManual, renderSettlementDailyPdf, shiftOf } from '../src/lib/settlement/daily-pdf';
import type { CrmTransaction, Mt5Deal } from '../src/lib/settlement/types';

const OUT = process.env.PDF_OUT_DIR;

function fakeReport(values: Record<string, number | null>, reasons: Array<[string, string, number]>): OnboardingReport {
  return {
    total: { registrations: values.registrations, kycRejected: values.kycRejected, manualKycApproved: values.manual, autoKycApproved: values.auto, firstAccount: values.first, additionalAccount: values.additional, realAccountApproved: values.real, ftd: values.ftd },
    rejectionReasons: { totalRejected: 0, robotRejected: 0, staffRejected: 0, rejectedReasonColumnFilled: 0, rejectedReasonMatchesRemark: 0, robotRule: '', reasons: reasons.map(([categoryId, categoryLabel, total]) => ({ categoryId, categoryLabel, robot: 0, staff: total, total, samples: [] })) },
  } as unknown as OnboardingReport;
}

test('same day previous month clamps to the month end', () => {
  assert.equal(sameDayPreviousMonth('2026-12-01'), '2026-11-01');
  assert.equal(sameDayPreviousMonth('2026-03-31'), '2026-02-28');
  assert.equal(sameDayPreviousMonth('2026-01-15'), '2025-12-15');
});

test('onboarding PDF rows follow the sheet and render a PDF', async () => {
  const current = fakeReport({ registrations: 1222, kycRejected: 354, manual: 56, auto: 305, first: 305, additional: 56, real: 417, ftd: 132 }, [['ktp', 'KTP', 138], ['data_diri', 'Personal Information', 166], ['selfie', 'Selfie', 26]]);
  const compare = fakeReport({ registrations: 426, kycRejected: 119, manual: 0, auto: 7, first: 7, additional: 13, real: 20, ftd: 10 }, [['ktp', 'KTP', 1]]);
  assert.deepEqual(performanceRows(current).map(row => row.value), [1222, 354, 56, 305, 305, 56, 417, 132]);
  const reasons = rejectionRows(current, compare);
  assert.deepEqual(reasons.map(row => [row.label, row.current, row.compare]), [['KTP', 138, 1], ['Selfie', 26, 0], ['Personal Information', 166, 0]]);
  const hours = overnightRows([{ hour: 23, step: 'auto_kyc', events: 16 }, { hour: 0, step: 'auto_kyc', events: 8 }, { hour: 0, step: 'manual_kyc', events: 10 }]);
  assert.equal(hours[0].hour, 23);
  assert.deepEqual(hours[1], { hour: 0, auto: 8, manual: 10 });
  const pdf = await renderDailyOnboardingPdf({ date: '2026-12-01', compareDate: '2026-11-01', current, compare, hours: { current: hours, compare: overnightRows([]) } });
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  if (OUT) writeFileSync(`${OUT}/Daily-Onboarding-Report-2026-12-01.pdf`, pdf);
});

const tx = (direction: 'deposit' | 'withdrawal', requestedAt: string, completedAt: string | null, amountUsd: number, status = 'Successful', rate: 1 | 10000 = 10000): CrmTransaction => ({
  direction, reference: requestedAt, ticket: null, accountNo: '1', uid: null, fundingMethod: 'Bank', requestedAt, completedAt, status,
  amountUsd, transferAmount: null, transferCurrency: null, rate, channel: null, paymentMethod: null, gatewayReference: null,
});

test('settlement shifts split at 14:00 and 22:00 WIB inside the 06:00–06:00 window', () => {
  const window = dailyWindow('2026-12-01');
  assert.equal(window.start, '2026-11-30T23:00:00.000Z');
  assert.equal(shiftOf('2026-11-30T23:00:00.000Z', window), 's1'); // 06:00 WIB
  assert.equal(shiftOf('2026-12-01T06:59:59.000Z', window), 's1'); // 13:59 WIB
  assert.equal(shiftOf('2026-12-01T07:00:00.000Z', window), 's2'); // 14:00 WIB
  assert.equal(shiftOf('2026-12-01T15:00:00.000Z', window), 's3'); // 22:00 WIB
  assert.equal(shiftOf('2026-12-01T22:59:59.000Z', window), 's3'); // 05:59 WIB next day
  assert.equal(shiftOf('2026-12-01T23:00:00.000Z', window), null);
  assert.equal(hms(229), '00:03:49');
});

test('settlement daily totals, closing balance and PDF', async () => {
  const deposits = [
    tx('deposit', '2026-12-01T01:00:00.000Z', '2026-12-01T01:04:00.000Z', 100),
    tx('deposit', '2026-12-01T08:00:00.000Z', '2026-12-01T08:02:00.000Z', 50),
    tx('deposit', '2026-12-01T08:00:00.000Z', '2026-12-01T08:02:00.000Z', 999, 'Unsuccessful'),
    tx('deposit', '2026-12-01T16:00:00.000Z', '2026-12-01T16:06:00.000Z', 20, 'Successful', 1),
  ];
  const withdrawals = [tx('withdrawal', '2026-11-30T20:00:00.000Z', '2026-12-01T02:00:00.000Z', 30)];
  const refunds = [{ occurredAt: '2026-12-01T09:00:00.000Z' } as Mt5Deal];
  const data = buildSettlementDaily('2026-12-01', deposits, withdrawals, refunds);
  assert.deepEqual(data.deposit.hits, { s1: 1, s2: 1, s3: 1 });
  assert.deepEqual(data.deposit.idr, { s1: 1_000_000, s2: 500_000, s3: 0 });
  assert.deepEqual(data.deposit.usd, { s1: 0, s2: 0, s3: 20 });
  assert.deepEqual(data.refund.hits, { s1: 0, s2: 1, s3: 0 });
  assert.equal(data.avgSeconds.deposit, 240);
  const manual = parseManual({ opening: '5,878,999,483.92', adj_s1: '484300', adj_s2: 180400, recon_s3: '900000', err_s1: '', wdNote: 'incl. KBI Depo 2.5 bio', preparedBy: 'Shift PIC' });
  assert.equal(manual.openingBalance, 5878999483.92);
  assert.deepEqual(manual.adjustment, { s1: 484300, s2: 180400, s3: 0 });
  assert.equal(closingBalance(data, manual), 5878999483.92 + 1_500_000 - 300_000 - 664_700);
  assert.equal(closingBalance(data, parseManual({})), null);
  const pdf = await renderSettlementDailyPdf(data, manual);
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  if (OUT) writeFileSync(`${OUT}/SLA-Report-Settlement-2026-12-01.pdf`, pdf);
});
