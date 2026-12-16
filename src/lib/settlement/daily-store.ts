/** Loads the Settlement daily report (CRM rows + saved team figures) and saves those figures. */
import { queryAll, queryOne } from '@/lib/database';
import type { UploadActor } from '@/lib/monthly-report/store';
import { buildSettlementDaily, closingBalance, dailyWindow, parseManual, type SettlementDailyData } from './daily';
import { loadCrm, loadSettlementCoverage } from './store';

export interface DailyInputs { date: string; fields: Record<string, string>; updatedByName: string | null; updatedAt: string }
interface InputRow extends Record<string, unknown> { report_date: string; fields: Record<string, string>; updated_by_name: string | null; updated_at: string | Date }

const COLUMNS = `to_char(report_date, 'YYYY-MM-DD') AS report_date, fields, updated_by_name, updated_at`;
const toInputs = (row: InputRow): DailyInputs => ({ date: row.report_date, fields: row.fields, updatedByName: row.updated_by_name, updatedAt: new Date(row.updated_at).toISOString() });

export async function loadDailyInputs(from: string, to = from): Promise<Map<string, DailyInputs>> {
  const rows = await queryAll<InputRow>(`SELECT ${COLUMNS} FROM settlement_daily_inputs WHERE report_date BETWEEN ?::date AND ?::date`, [from, to]);
  return new Map(rows.map(row => [row.report_date, toInputs(row)]));
}

export async function saveDailyInputs(date: string, fields: Record<string, string>, actor: UploadActor): Promise<DailyInputs> {
  const row = await queryOne<InputRow>(
    `INSERT INTO settlement_daily_inputs (report_date, fields, updated_by, updated_by_name) VALUES (?::date, ?::jsonb, ?, ?)
     ON CONFLICT (report_date) DO UPDATE SET fields = EXCLUDED.fields, updated_by = EXCLUDED.updated_by,
       updated_by_name = EXCLUDED.updated_by_name, updated_at = CURRENT_TIMESTAMP
     RETURNING ${COLUMNS}`,
    [date, JSON.stringify(fields), actor.id, actor.name],
  );
  return toInputs(row as InputRow);
}

/** One report per date, from a single CRM read. `dates` must be sorted. */
export async function loadSettlementDays(dates: string[]): Promise<SettlementDailyData[]> {
  if (!dates.length) return [];
  const start = dailyWindow(dates[0]).start;
  const end = dailyWindow(dates[dates.length - 1]).end;
  const [deposits, withdrawals, coverage] = await Promise.all([loadCrm('deposit', start, end), loadCrm('withdrawal', start, end), loadSettlementCoverage()]);
  const through = { deposit: coverage.settlement_crm_deposit ?? null, withdrawal: coverage.settlement_crm_withdrawal ?? null };
  return dates.map(date => buildSettlementDaily(date, deposits, withdrawals, through));
}

export const loadSettlementDaily = async (date: string) => (await loadSettlementDays([date]))[0];

/** Closing balance of the latest earlier day that has an opening balance: the suggested opening for `date`. */
export async function loadPreviousClosing(date: string): Promise<{ date: string; closing: number } | null> {
  const row = await queryOne<InputRow>(
    `SELECT ${COLUMNS} FROM settlement_daily_inputs WHERE report_date < ?::date AND fields->>'opening' IS NOT NULL ORDER BY report_date DESC LIMIT 1`,
    [date],
  );
  if (!row) return null;
  const closing = closingBalance(await loadSettlementDaily(row.report_date), parseManual(row.fields));
  return closing === null ? null : { date: row.report_date, closing };
}
