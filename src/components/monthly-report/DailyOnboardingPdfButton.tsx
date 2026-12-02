'use client';

import { useState } from 'react';
import { TextInput } from '@/components/ui/dashboard';
import { PdfField, PdfReportButton } from '@/components/report-pdf/PdfReportButton';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const todayWib = () => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);

function sameDayPreviousMonth(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  const last = new Date(Date.UTC(year, month - 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 2, Math.min(day, last))).toISOString().slice(0, 10);
}

/** Daily Onboarding Report PDF: one day against a comparison day (default: same day last month). */
export function DailyOnboardingPdfButton({ defaultDate }: { defaultDate?: string }) {
  const initial = defaultDate && DATE_RE.test(defaultDate) ? defaultDate : todayWib();
  const [date, setDate] = useState(initial);
  const [compare, setCompare] = useState(sameDayPreviousMonth(initial));
  const [compareTouched, setCompareTouched] = useState(false);
  const valid = DATE_RE.test(date) && DATE_RE.test(compare);
  return (
    <PdfReportButton
      title="Daily Onboarding Report (PDF)"
      href={valid ? `/api/monthly-report/daily-pdf?${new URLSearchParams({ date, compare })}` : null}
    >
      <PdfField label="Report date">
        <TextInput type="date" value={date} onChange={e => {
          setDate(e.target.value);
          if (!compareTouched && DATE_RE.test(e.target.value)) setCompare(sameDayPreviousMonth(e.target.value));
        }} />
      </PdfField>
      <PdfField label="Compare with" hint="Defaults to the same day last month.">
        <TextInput type="date" value={compare} onChange={e => { setCompare(e.target.value); setCompareTouched(true); }} />
      </PdfField>
    </PdfReportButton>
  );
}
