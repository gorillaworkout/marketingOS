import { NextRequest, NextResponse } from 'next/server';
import { addDays } from '@/lib/monthly-report/periods';
import { todayWib } from '@/lib/monthly-report/service';
import { requireSettlementReport } from '@/lib/settlement/service';
import { isIsoDate } from '@/lib/settlement/daily';
import { loadDailyInputs, loadSettlementDays } from '@/lib/settlement/daily-store';
import { buildSettlementMonthWorkbook, settlementMonthFileName } from '@/lib/settlement/daily-xlsx';

export const dynamic = 'force-dynamic';

/** GET ?month=YYYY-MM → one sheet per working day up to today; a weekend day is added when figures were saved for it. */
export async function GET(request: NextRequest) {
  const user = await requireSettlementReport(request);
  if (user instanceof NextResponse) return user;
  const month = request.nextUrl.searchParams.get('month') ?? '';
  const first = `${month}-01`;
  if (!isIsoDate(first)) return NextResponse.json({ error: 'month must be YYYY-MM' }, { status: 400 });
  const today = todayWib();
  const all: string[] = [];
  for (let date = first; date.startsWith(month) && date <= today; date = addDays(date, 1)) all.push(date);
  const inputs = all.length ? await loadDailyInputs(first, all[all.length - 1]) : new Map();
  const dates = all.filter(date => inputs.has(date) || ![0, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay()));
  const days = await loadSettlementDays(dates);
  const file = await buildSettlementMonthWorkbook(days.map(data => ({ data, fields: inputs.get(data.date)?.fields ?? {} })));
  return new NextResponse(new Uint8Array(file), {
    headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${settlementMonthFileName(month)}"`, 'Cache-Control': 'no-store' },
  });
}
