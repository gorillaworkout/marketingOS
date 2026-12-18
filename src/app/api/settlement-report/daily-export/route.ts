import { NextRequest, NextResponse } from 'next/server';
import { todayWib } from '@/lib/monthly-report/service';
import { EXPORT_CONTENT_TYPES, datesBetween, exportRange, isExportFormat, isExportPeriod, rangeCutNote } from '@/lib/report-export-period';
import { requireSettlementReport } from '@/lib/settlement/service';
import { cleanFields, isIsoDate, parseManual } from '@/lib/settlement/daily';
import { renderSettlementDailyPdf, renderSettlementRecapPdf, settlementDailyPdfFileName, settlementRecapPdfFileName } from '@/lib/settlement/daily-pdf';
import { settlementRecap } from '@/lib/settlement/daily-recap';
import { loadDailyInputs, loadSettlementDays } from '@/lib/settlement/daily-store';
import { buildSettlementMonthWorkbook, settlementExportFileName } from '@/lib/settlement/daily-xlsx';

export const dynamic = 'force-dynamic';

const weekend = (date: string) => [0, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay());

/**
 * POST { period: day|week|month, format: pdf|xlsx, date, ...form fields } → SLA Report Settlement.
 * Day: the daily report; form fields left out fall back to the figures saved for that date.
 * Week (Monday–Sunday) and month: a recap PDF, or Excel with a Summary sheet and one sheet per day,
 * over working days up to today plus weekend days that have saved figures. Form fields are ignored.
 */
export async function POST(request: NextRequest) {
  const user = await requireSettlementReport(request);
  if (user instanceof NextResponse) return user;
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const { period, format, date } = body ?? {};
  if (!isExportPeriod(period) || !isExportFormat(format) || !isIsoDate(date)) return NextResponse.json({ error: 'period must be day, week or month, format pdf or xlsx, date YYYY-MM-DD' }, { status: 400 });
  const range = exportRange(period, date, todayWib());
  if (!range) return NextResponse.json({ error: 'date cannot be in the future' }, { status: 400 });

  let file: Buffer;
  let name: string;
  if (period === 'day') {
    const { error } = cleanFields(body);
    if (error) return NextResponse.json({ error }, { status: 400 });
    const [[data], saved] = await Promise.all([loadSettlementDays([date]), loadDailyInputs(date)]);
    // Same rule as the daily PDF: a typed value wins over the saved one, and a blank one clears it.
    const fields = { ...saved.get(date)?.fields, ...body } as Record<string, string>;
    if (format === 'pdf') { file = await renderSettlementDailyPdf(data, parseManual(fields)); name = settlementDailyPdfFileName(date); }
    else { file = await buildSettlementMonthWorkbook([{ data, fields }]); name = settlementExportFileName(date); }
  } else {
    const inputs = await loadDailyInputs(range.from, range.to);
    const dates = datesBetween(range.from, range.to).filter(day => inputs.has(day) || !weekend(day));
    const days = (await loadSettlementDays(dates)).map(data => ({ data, fields: inputs.get(data.date)?.fields ?? {} }));
    const recap = settlementRecap(days.map(({ data, fields }) => ({ data, manual: parseManual(fields) })));
    if (format === 'pdf') { file = await renderSettlementRecapPdf(recap, { label: range.label, from: range.from, to: range.to, cutNote: rangeCutNote(range) }); name = settlementRecapPdfFileName(range.fileKey); }
    else { file = await buildSettlementMonthWorkbook(days, { recap, label: range.label }); name = settlementExportFileName(range.fileKey); }
  }
  return new NextResponse(new Uint8Array(file), {
    headers: { 'Content-Type': EXPORT_CONTENT_TYPES[format], 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store' },
  });
}
