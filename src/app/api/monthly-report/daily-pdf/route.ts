import { NextRequest, NextResponse } from 'next/server';
import { dailyOnboardingPdfFileName, renderDailyOnboardingPdf } from '@/lib/monthly-report/daily-pdf';
import { isIsoDate, sameDayPreviousMonth } from '@/lib/monthly-report/daily-sheet';
import { loadOnboardingDaily } from '@/lib/monthly-report/daily-store';
import { requireMonthlyReport, todayWib } from '@/lib/monthly-report/service';

export const dynamic = 'force-dynamic';

/** GET ?date=YYYY-MM-DD[&compare=YYYY-MM-DD] → Daily Onboarding Report PDF. compare defaults to the same day last month. */
export async function GET(request: NextRequest) {
  const user = await requireMonthlyReport(request);
  if (user instanceof NextResponse) return user;
  const params = request.nextUrl.searchParams;
  const date = params.get('date') || todayWib();
  const compare = params.get('compare') || (isIsoDate(date) ? sameDayPreviousMonth(date) : '');
  if (!isIsoDate(date) || !isIsoDate(compare)) return NextResponse.json({ error: 'date and compare must be YYYY-MM-DD' }, { status: 400 });
  const pdf = await renderDailyOnboardingPdf(await loadOnboardingDaily(date, compare));
  return new NextResponse(new Uint8Array(pdf), {
    headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${dailyOnboardingPdfFileName(date)}"`, 'Cache-Control': 'no-store' },
  });
}
