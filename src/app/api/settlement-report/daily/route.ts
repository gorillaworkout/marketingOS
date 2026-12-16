import { NextRequest, NextResponse } from 'next/server';
import { todayWib, uploadActor } from '@/lib/monthly-report/service';
import { requireSettlementReport } from '@/lib/settlement/service';
import { cleanFields, isIsoDate } from '@/lib/settlement/daily';
import { loadDailyInputs, loadPreviousClosing, loadSettlementDaily, saveDailyInputs } from '@/lib/settlement/daily-store';

export const dynamic = 'force-dynamic';

/** GET ?date=YYYY-MM-DD → the day's CRM figures, the figures saved by the team, and the previous closing balance. */
export async function GET(request: NextRequest) {
  const user = await requireSettlementReport(request);
  if (user instanceof NextResponse) return user;
  const date = request.nextUrl.searchParams.get('date') ?? '';
  if (!isIsoDate(date)) return NextResponse.json({ error: 'date must be YYYY-MM-DD' }, { status: 400 });
  const [data, inputs, previous] = await Promise.all([loadSettlementDaily(date), loadDailyInputs(date), loadPreviousClosing(date)]);
  return NextResponse.json({ data, saved: inputs.get(date) ?? null, previous }, { headers: { 'Cache-Control': 'no-store' } });
}

/** PUT { date, ...form fields } replaces the figures saved for that date. */
export async function PUT(request: NextRequest) {
  const user = await requireSettlementReport(request, { upload: true });
  if (user instanceof NextResponse) return user;
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!isIsoDate(body?.date)) return NextResponse.json({ error: 'date must be YYYY-MM-DD' }, { status: 400 });
  if (body.date > todayWib()) return NextResponse.json({ error: 'The report date cannot be in the future' }, { status: 400 });
  const { fields, error } = cleanFields(body);
  if (error) return NextResponse.json({ error }, { status: 400 });
  return NextResponse.json({ saved: await saveDailyInputs(body.date, fields, await uploadActor(user)) });
}
