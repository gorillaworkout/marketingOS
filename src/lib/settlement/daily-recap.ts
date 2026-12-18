/**
 * Weekly and monthly recap of the Settlement daily report: one row per report day plus a total.
 * Pure, shared by the recap PDF and the Summary sheet of the Excel export.
 *  - hits, refunds, errors and amounts add up; a day without CRM data adds nothing to hits
 *  - average times are weighted by how many transactions each day timed
 *  - the period opens with the first day's opening balance and closes with the last day's closing
 */
import { closingBalance, sumShifts, totalDeposit, totalWithdrawal, type SettlementDailyData, type SettlementDailyManual } from './daily';

export interface SettlementRecapRow {
  date: string;
  depositHits: number | null;
  withdrawalHits: number | null;
  refunds: number;
  errors: number;
  depositSeconds: number | null;
  withdrawalSeconds: number | null;
  opening: number | null;
  deposit: number | null;
  withdrawal: number | null;
  /** True when no bank mutation was entered, so the amount is the CRM total. */
  depositFromCrm: boolean;
  withdrawalFromCrm: boolean;
  adjustment: number;
  recon: number;
  closing: number | null;
}
export interface SettlementRecap { rows: SettlementRecapRow[]; total: SettlementRecapRow }

const cents = (value: number) => Math.round(value * 100) / 100;

export function settlementRecap(days: Array<{ data: SettlementDailyData; manual: SettlementDailyManual }>): SettlementRecap {
  const rows = days.map(({ data, manual }): SettlementRecapRow => {
    const deposit = totalDeposit(data, manual);
    const withdrawal = totalWithdrawal(data, manual);
    return {
      date: data.date,
      depositHits: data.hasCrm.deposit ? sumShifts(data.deposit.hits) : null,
      withdrawalHits: data.hasCrm.withdrawal ? sumShifts(data.withdrawal.hits) : null,
      refunds: sumShifts(manual.refunds),
      errors: sumShifts(manual.errors),
      depositSeconds: data.avgSeconds.deposit,
      withdrawalSeconds: data.avgSeconds.withdrawal,
      opening: manual.openingBalance,
      deposit: deposit ? cents(sumShifts(deposit)) : null,
      withdrawal: withdrawal ? cents(sumShifts(withdrawal)) : null,
      depositFromCrm: !manual.bankDeposit,
      withdrawalFromCrm: !manual.bankWithdrawal,
      adjustment: cents(sumShifts(manual.adjustment)),
      recon: cents(sumShifts(manual.reconDifference)),
      closing: closingBalance(data, manual),
    };
  });
  const sum = (pick: (row: SettlementRecapRow) => number | null) => {
    const values = rows.map(pick).filter((value): value is number => value !== null);
    return values.length ? cents(values.reduce((a, b) => a + b, 0)) : null;
  };
  const weighted = (side: 'deposit' | 'withdrawal') => {
    let seconds = 0;
    let count = 0;
    for (const { data } of days) {
      const avg = data.avgSeconds[side];
      if (avg === null || !data.timed[side]) continue;
      seconds += avg * data.timed[side];
      count += data.timed[side];
    }
    return count ? seconds / count : null;
  };
  const total: SettlementRecapRow = {
    date: 'Total',
    depositHits: sum(row => row.depositHits),
    withdrawalHits: sum(row => row.withdrawalHits),
    refunds: sum(row => row.refunds) ?? 0,
    errors: sum(row => row.errors) ?? 0,
    depositSeconds: weighted('deposit'),
    withdrawalSeconds: weighted('withdrawal'),
    opening: rows[0]?.opening ?? null,
    deposit: sum(row => row.deposit),
    withdrawal: sum(row => row.withdrawal),
    depositFromCrm: rows.some(row => row.depositFromCrm),
    withdrawalFromCrm: rows.some(row => row.withdrawalFromCrm),
    adjustment: sum(row => row.adjustment) ?? 0,
    recon: sum(row => row.recon) ?? 0,
    closing: rows[rows.length - 1]?.closing ?? null,
  };
  return { rows, total };
}
