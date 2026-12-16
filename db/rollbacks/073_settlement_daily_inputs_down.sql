-- Rollback 073. Drops the saved Settlement daily report figures; take a backup first.
BEGIN;

DROP TABLE IF EXISTS settlement_daily_inputs;

DELETE FROM schema_migrations WHERE name = '073_settlement_daily_inputs.sql';

COMMIT;
