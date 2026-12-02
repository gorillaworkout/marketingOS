import { NextRequest, NextResponse } from 'next/server';
import { requireSettlementReport } from '@/lib/settlement/service';
import { isIsoDate, loadSettlementDaily, parseManual, renderSettlementDailyPdf, settlementDailyPdfFileName } from '@/lib/settlement/daily-pdf';

export const dynamic = 'force-dynamic';

/** POST { date, opening?, adj_s1.., recon_s1.., err_s1.., wdNote?, notes?, preparedBy?, approvedBy? } → SLA Report Settlement PDF. */
export async function POST(request: NextRequest) {
  const user = await requireSettlementReport(request);
  if (user instanceof NextResponse) return user;
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const date = typeof body?.date === 'string' ? body.date : '';
  if (!isIsoDate(date)) return NextResponse.json({ error: 'date must be YYYY-MM-DD' }, { status: 400 });
  const pdf = await renderSettlementDailyPdf(await loadSettlementDaily(date), parseManual(body));
  return new NextResponse(new Uint8Array(pdf), {
    headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${settlementDailyPdfFileName(date)}"`, 'Cache-Control': 'no-store' },
  });
}
