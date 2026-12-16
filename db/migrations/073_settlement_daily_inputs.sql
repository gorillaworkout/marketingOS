-- Settlement daily report: figures the team enters per report date (opening bank balance, bank
-- mutation totals, bank charges, reconciliation difference, refunds, errors, notes).
-- `fields` holds only the known form keys, validated by the API (src/lib/settlement/daily.ts).
--
-- Idempotent. No secrets, no data.
-- Rollback script: db/rollbacks/073_settlement_daily_inputs_down.sql

BEGIN;

CREATE TABLE IF NOT EXISTS settlement_daily_inputs (
  report_date DATE PRIMARY KEY,
  fields JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

COMMIT;
