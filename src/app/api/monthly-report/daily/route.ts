import { NextRequest, NextResponse } from 'next/server';
import { isIsoDate, sameDayPreviousMonth } from '@/lib/monthly-report/daily-sheet';
import { loadOnboardingDaily } from '@/lib/monthly-report/daily-store';
import { requireMonthlyReport } from '@/lib/monthly-report/service';

export const dynamic = 'force-dynamic';

/** GET ?date=YYYY-MM-DD[&compare=YYYY-MM-DD] → the Daily Onboarding Report as JSON. compare defaults to the same day last month. */
export async function GET(request: NextRequest) {
  const user = await requireMonthlyReport(request);
  if (user instanceof NextResponse) return user;
  const params = request.nextUrl.searchParams;
  const date = params.get('date');
  const compare = params.get('compare') || (isIsoDate(date) ? sameDayPreviousMonth(date) : '');
  if (!isIsoDate(date) || !isIsoDate(compare)) return NextResponse.json({ error: 'date and compare must be YYYY-MM-DD' }, { status: 400 });
  return NextResponse.json(await loadOnboardingDaily(date, compare), { headers: { 'Cache-Control': 'no-store' } });
}
