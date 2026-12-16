import { NextRequest, NextResponse } from 'next/server';
import { requireSettlementReport } from '@/lib/settlement/service';
import { cleanFields, isIsoDate, parseManual } from '@/lib/settlement/daily';
import { renderSettlementDailyPdf, settlementDailyPdfFileName } from '@/lib/settlement/daily-pdf';
import { loadDailyInputs, loadSettlementDaily } from '@/lib/settlement/daily-store';

export const dynamic = 'force-dynamic';

/** POST { date, ...form fields } → SLA Report Settlement PDF. Keys left out fall back to the figures saved for that date; a blank value clears it. */
export async function POST(request: NextRequest) {
  const user = await requireSettlementReport(request);
  if (user instanceof NextResponse) return user;
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const date = typeof body?.date === 'string' ? body.date : '';
  if (!isIsoDate(date)) return NextResponse.json({ error: 'date must be YYYY-MM-DD' }, { status: 400 });
  const { error } = cleanFields(body);
  if (error) return NextResponse.json({ error }, { status: 400 });
  const [data, saved] = await Promise.all([loadSettlementDaily(date), loadDailyInputs(date)]);
  const pdf = await renderSettlementDailyPdf(data, parseManual({ ...saved.get(date)?.fields, ...body }));
  return new NextResponse(new Uint8Array(pdf), {
    headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${settlementDailyPdfFileName(date)}"`, 'Cache-Control': 'no-store' },
  });
}
