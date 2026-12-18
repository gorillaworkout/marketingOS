import { NextRequest, NextResponse } from 'next/server';
import { dailyOnboardingPdfFileName, onboardingRecapPdfFileName, renderDailyOnboardingPdf, renderOnboardingRecapPdf } from '@/lib/monthly-report/daily-pdf';
import { onboardingRecap } from '@/lib/monthly-report/daily-recap';
import { isIsoDate, sameDayPreviousMonth } from '@/lib/monthly-report/daily-sheet';
import { loadOnboardingDaily, loadOnboardingRange } from '@/lib/monthly-report/daily-store';
import { buildOnboardingMonthWorkbook, onboardingExportFileName } from '@/lib/monthly-report/daily-xlsx';
import { requireMonthlyReport, todayWib } from '@/lib/monthly-report/service';
import { EXPORT_CONTENT_TYPES, exportRange, isExportFormat, isExportPeriod, rangeCutNote } from '@/lib/report-export-period';

export const dynamic = 'force-dynamic';

/**
 * GET ?period=day|week|month&format=pdf|xlsx&date=YYYY-MM-DD[&compare=YYYY-MM-DD] → Daily Onboarding Report.
 * Day: one day against `compare` (default the same day last month). Week (Monday–Sunday) and month,
 * up to today: a recap PDF, or Excel with a Summary sheet and one sheet per day.
 */
export async function GET(request: NextRequest) {
  const user = await requireMonthlyReport(request);
  if (user instanceof NextResponse) return user;
  const params = request.nextUrl.searchParams;
  const period = params.get('period');
  const format = params.get('format');
  const date = params.get('date') ?? '';
  if (!isExportPeriod(period) || !isExportFormat(format) || !isIsoDate(date)) return NextResponse.json({ error: 'period must be day, week or month, format pdf or xlsx, date YYYY-MM-DD' }, { status: 400 });
  const range = exportRange(period, date, todayWib());
  if (!range) return NextResponse.json({ error: 'date cannot be in the future' }, { status: 400 });

  let file: Buffer;
  let name: string;
  if (period === 'day') {
    const compare = params.get('compare') || sameDayPreviousMonth(date);
    if (!isIsoDate(compare)) return NextResponse.json({ error: 'compare must be YYYY-MM-DD' }, { status: 400 });
    const report = await loadOnboardingDaily(date, compare);
    if (format === 'pdf') { file = await renderDailyOnboardingPdf(report); name = dailyOnboardingPdfFileName(date); }
    else { file = await buildOnboardingMonthWorkbook([report]); name = onboardingExportFileName(date); }
  } else {
    const reports = await loadOnboardingRange(range.from, range.to);
    const recap = onboardingRecap(reports);
    if (format === 'pdf') { file = await renderOnboardingRecapPdf(recap, { label: range.label, cutNote: rangeCutNote(range) }); name = onboardingRecapPdfFileName(range.fileKey); }
    else { file = await buildOnboardingMonthWorkbook(reports, { recap, label: range.label }); name = onboardingExportFileName(range.fileKey); }
  }
  return new NextResponse(new Uint8Array(file), {
    headers: { 'Content-Type': EXPORT_CONTENT_TYPES[format], 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store' },
  });
}
