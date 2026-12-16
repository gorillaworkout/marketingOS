import { NextRequest, NextResponse } from 'next/server';
import { isIsoDate } from '@/lib/monthly-report/daily-sheet';
import { loadOnboardingMonth } from '@/lib/monthly-report/daily-store';
import { buildOnboardingMonthWorkbook, onboardingMonthFileName } from '@/lib/monthly-report/daily-xlsx';
import { requireMonthlyReport, todayWib } from '@/lib/monthly-report/service';

export const dynamic = 'force-dynamic';

/** GET ?month=YYYY-MM → one sheet per day up to today. */
export async function GET(request: NextRequest) {
  const user = await requireMonthlyReport(request);
  if (user instanceof NextResponse) return user;
  const month = request.nextUrl.searchParams.get('month') ?? '';
  if (!isIsoDate(`${month}-01`)) return NextResponse.json({ error: 'month must be YYYY-MM' }, { status: 400 });
  const file = await buildOnboardingMonthWorkbook(await loadOnboardingMonth(month, todayWib()));
  return new NextResponse(new Uint8Array(file), {
    headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${onboardingMonthFileName(month)}"`, 'Cache-Control': 'no-store' },
  });
}
