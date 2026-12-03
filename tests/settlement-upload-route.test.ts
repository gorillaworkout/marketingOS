import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { detectSettlementKind } from '../src/lib/settlement/detect';
import { parseMt5DepositWithdrawal } from '../src/lib/settlement/mt5-parse';
import { routeSettlementFile } from '../src/lib/settlement/upload-route';
import { dayDeals, mt5DwText } from './fixtures/settlement';

const utf16 = (text: string) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);

const DW_HEAD = [
  "Trades\\Deposit and Withdrawal Report for '*' from '2026.11.01' to '2026.11.10'",
  'Deal\tLogin\tName\tTime\tComment\tAmount\tCurrency',
].join('\r\n');

const DEALS_HEAD = [
  "Trades\\Deals History Report for '*' from '2026.10.01' to '2026.10.05'",
  'Deal\tLogin\tTime\tEntry\tVolume\tCommission\tFee\tSwap\tProfit\tCurrency',
].join('\r\n');

describe('settlement upload routing', () => {
  it('keeps an MT5 Deposit and Withdrawal UTF-16 head on the standard path', () => {
    assert.equal(routeSettlementFile(utf16(DW_HEAD), 'Deposit and Withdrawal 2026.11.01-10.csv'), 'standard');
    const file = mt5DwText(dayDeals);
    assert.equal(routeSettlementFile(file.subarray(0, 512), 'Deposit and Withdrawal.csv'), 'standard');
    assert.equal(detectSettlementKind(file), 'settlement_mt5_dw');
    assert.deepEqual(parseMt5DepositWithdrawal(file).errors, []);
  });

  it('sends a Deals History UTF-16 head to the chunked flow', () => {
    assert.equal(routeSettlementFile(utf16(DEALS_HEAD), 'Deals-History-Oct1-5.csv'), 'deals_history');
  });

  it('leaves xlsx, plain csv, and a UTF-16 file without the Deals History title on the standard path', () => {
    assert.equal(routeSettlementFile(Buffer.from([0x50, 0x4b, 0x03, 0x04]), 'crm_deposit.xlsx'), 'standard');
    assert.equal(routeSettlementFile(Buffer.from('Deal,Login\n1,2\n'), 'plain.csv'), 'standard');
    assert.equal(routeSettlementFile(utf16('Deal\tLogin\tCommission'), 'notes.csv'), 'standard');
    assert.equal(routeSettlementFile(utf16('Login\tAmount'), 'notes.csv'), 'standard');
  });
});

describe('MT5 exports without the title line (newer MT5 Manager)', () => {
  it('detects a Deposit and Withdrawal export that starts at the header', () => {
    const file = utf16(['Deal\tLogin\tName\tTime\tComment\tAmount\tCurrency', '122478644\t2066348\tSLAMET\t2026.11.01 00:05:07\tCRM-D-1\t20.00\tUSD', 'Total\t\t\t\t\t20.00\tUSD'].join('\r\n'));
    assert.equal(routeSettlementFile(file.subarray(0, 512), 'Deposit and Withdrawal 2026_12_03.csv'), 'standard');
    assert.equal(detectSettlementKind(file), 'settlement_mt5_dw');
    assert.deepEqual(parseMt5DepositWithdrawal(file).errors, []);
  });

  it('sends an untitled Deals History export to the chunked flow and sums every footer currency line', async () => {
    const { ingestDealsBytes } = await import('../src/lib/settlement/deals-ingest');
    const { untitledRange } = await import('../src/lib/settlement/deals-store');
    const header = 'Deal\tLogin\tTime\tEntry\tVolume\tCommission\tFee\tSwap\tProfit\tCurrency';
    const file = utf16([
      header,
      '1\t50000596\t2026.09.05 08:57:51.949\tin\t0.02\t-0.16\t0.00\t0.00\t0.00\tUSC',
      '2\t50000597\t2026.09.06 10:00:00.000\tout\t0.10\t-1.00\t0.00\t-0.50\t3.00\tUSD',
      'Total\t\t\t\t0.02\t-0.16\t0.00\t0.00\t0.00\tUSC',
      '\t\t\t\t0.10\t-1.00\t0.00\t-0.50\t3.00\tUSD',
    ].join('\r\n'));
    assert.equal(routeSettlementFile(file.subarray(0, 512), 'Deals History 2026_12_03.csv'), 'deals_history');
    const opened: string[] = [];
    let committed: { commission: number; swap: number } | null = null;
    const result = await ingestDealsBytes((async function* () { yield file; })(), {
      open: async title => { opened.push(title); },
      chunk: async () => undefined,
      commit: async footer => { committed = footer; },
    });
    assert.deepEqual(opened, ['']);
    assert.equal(result.deals, 2);
    assert.ok(committed);
    assert.ok(Math.abs((committed as { commission: number }).commission - -1.16) < 1e-9);
    assert.ok(Math.abs((committed as { swap: number }).swap - -0.5) < 1e-9);
    assert.deepEqual(untitledRange(['2026-09-06', '2026-09-05']), { filter: '*', from: '2026-09-05', to: '2026-09-06', star: true });
    assert.equal(untitledRange([]), null);
  });
});
