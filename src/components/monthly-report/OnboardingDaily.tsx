'use client';

import { useEffect, useState } from 'react';
import { Button, DataTableFrame, FilterGroup, LoadingState, PageHeader, PageStack, Panel, TextInput, Toolbar } from '@/components/ui/dashboard';
import { PdfReportButton } from '@/components/report-pdf/PdfReportButton';
import { addDays } from '@/lib/monthly-report/periods';
import {
  REJECTION_NOTE, REJECTION_REASONS, hourLabel, isIsoDate, longDate, performanceRows, sameDayPreviousMonth, sumHours, topRejections,
  type HourRow, type OnboardingDailyReport,
} from '@/lib/monthly-report/daily-sheet';
import { formatInteger } from './brand';
import { ReportTabs } from './ReportTabs';

const todayWib = () => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
const num = (value: number | null | undefined) => (value === null || value === undefined ? 'No data' : formatInteger(value));
const right = 'px-4 py-2.5 text-right tabular-nums';
const left = 'px-4 py-2.5 text-left font-medium text-[var(--mos-text-secondary)]';
const headClass = 'text-xs text-[var(--mos-text-muted)]';
const rowClass = 'border-t border-[var(--mos-border-subtle)]';

/** Daily Onboarding Report on screen: one day against a comparison day (default: same day last month). */
export function OnboardingDaily() {
  const [date, setDate] = useState(() => addDays(todayWib(), -1));
  const [customCompare, setCustomCompare] = useState('');
  const compareDate = customCompare || sameDayPreviousMonth(date);
  const [report, setReport] = useState<OnboardingDailyReport | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/monthly-report/daily?date=${date}&compare=${compareDate}`, { signal: controller.signal })
      .then(async response => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || 'Could not load the daily report');
        if (!controller.signal.aborted) setReport(body);
      })
      .catch(err => { if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Could not load the daily report'); });
    return () => controller.abort();
  }, [date, compareDate]);

  const show = (nextDate: string, nextCompare: string) => {
    if (!isIsoDate(nextDate) || (nextDate === date && nextCompare === customCompare)) return;
    setReport(null);
    setError('');
    setDate(nextDate);
    setCustomCompare(nextCompare);
  };
  const changeDate = (next: string) => show(next, '');
  const month = date.slice(0, 7);
  const top = report ? topRejections(report.current) : [];
  const hourCells = (row: { auto: number; manual: number } | undefined) => [row?.auto, row?.manual, row && row.auto + row.manual].map((value, index) => <td key={index} className={`${right} ${index === 2 ? 'font-semibold' : ''}`}>{num(value)}</td>);
  const totals = (rows: HourRow[] | null) => (rows ? sumHours(rows) : undefined);
  const hours = report ? (report.current.hours ?? report.compare.hours ?? []) : [];

  return (
    <PageStack>
      <PageHeader
        eyebrow="Reports"
        title="Onboarding Reports"
        description="One day of registrations, accounts, KYC rejections and overnight KYC, next to the same day last month."
        actions={(
          <>
            <PdfReportButton label="Daily PDF" size="sm" title="Daily Onboarding Report (PDF)" href={`/api/monthly-report/daily-pdf?date=${date}&compare=${compareDate}`}>
              <p className="text-xs leading-5 text-[var(--mos-text-muted)]">{longDate(date)}, compared with {longDate(compareDate)}.</p>
            </PdfReportButton>
            <a className="inline-flex h-8 cursor-pointer items-center rounded-[var(--mos-radius-control)] border border-[var(--mos-border)] bg-[var(--mos-panel)] px-3 text-xs font-medium text-[var(--mos-text)] transition duration-150 hover:border-[var(--mos-border-strong)] hover:bg-white/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--mos-accent-ring)]" href={`/api/monthly-report/daily-xlsx?month=${month}`}>Excel for {month}</a>
          </>
        )}
      />
      <ReportTabs />
      <Toolbar>
        <FilterGroup>
          <Button size="sm" onClick={() => changeDate(addDays(date, -1))} aria-label="Previous day">‹</Button>
          <span className="w-44"><TextInput type="date" aria-label="Report date" value={date} max={todayWib()} onChange={e => changeDate(e.target.value)} /></span>
          <Button size="sm" onClick={() => changeDate(addDays(date, 1))} disabled={date >= todayWib()} aria-label="Next day">›</Button>
          <span className="pl-2 text-xs text-[var(--mos-text-muted)]">compared with</span>
          <span className="w-44"><TextInput type="date" aria-label="Comparison date" value={compareDate} max={todayWib()} onChange={e => { if (isIsoDate(e.target.value)) show(date, e.target.value); }} /></span>
        </FilterGroup>
      </Toolbar>
      {error && <Panel><p className="text-sm text-red-300">{error}</p></Panel>}
      {!report && !error && <LoadingState label="Loading the daily report" />}
      {report && (
        <>
          {(report.current.performance.registrations === null || !report.current.hours) && (
            <p className="text-sm text-amber-200">Some figures for {longDate(date)} show No data because no uploaded file covers that day yet. Add it in Uploads.</p>
          )}
          <DataTableFrame title="Registration & account performance">
            <table className="w-full min-w-[820px] text-sm">
              <thead className={headClass}><tr>
                <th scope="col" className="px-4 py-3 text-left font-medium">Metric</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">{longDate(date)}</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">{longDate(compareDate)}</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">Change</th>
                <th scope="col" className="px-4 py-3 text-left font-medium">Definition</th>
              </tr></thead>
              <tbody>
                {performanceRows(report.current).map((row, index) => {
                  const before = performanceRows(report.compare)[index].value;
                  const change = row.value === null || before === null ? null : row.value - before;
                  return (
                    <tr key={row.key} className={rowClass}>
                      <th scope="row" className={left}>{row.label}</th>
                      <td className={`${right} font-semibold text-[var(--mos-text)]`}>{num(row.value)}</td>
                      <td className={right}>{num(before)}</td>
                      <td className={right}>{change === null ? '—' : `${change > 0 ? '+' : ''}${formatInteger(change)}`}</td>
                      <td className="px-4 py-2.5 text-xs text-[var(--mos-text-muted)]">{row.note}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </DataTableFrame>
          <DataTableFrame title="KYC rejection" description={top.length ? `Most frequent: ${top.map(row => `${row.label} (${formatInteger(row.count)})`).join(', ')}.` : undefined}>
            <table className="w-full min-w-[560px] text-sm">
              <thead className={headClass}><tr>
                <th scope="col" className="px-4 py-3 text-left font-medium">Rejection reason</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">{longDate(date)}</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">{longDate(compareDate)}</th>
              </tr></thead>
              <tbody>
                {REJECTION_REASONS.map((label, index) => (
                  <tr key={label} className={rowClass}>
                    <th scope="row" className={left}>{label}</th>
                    <td className={`${right} font-semibold text-[var(--mos-text)]`}>{num(report.current.rejections?.[index])}</td>
                    <td className={right}>{num(report.compare.rejections?.[index])}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="border-t border-[var(--mos-border-subtle)] px-4 py-3 text-xs leading-5 text-[var(--mos-text-muted)]">Rejections by staff only. {REJECTION_NOTE}</p>
          </DataTableFrame>
          <DataTableFrame title="Overnight KYC submissions" description="Counted by the hour they came in (WIB). Auto was handled automatically, Manual was routed to manual review.">
            {hours.length === 0 ? <p className="px-4 py-6 text-sm text-[var(--mos-text-muted)]">No user_approved file covers these dates.</p> : (
              <table className="w-full min-w-[820px] text-sm">
                <thead className={headClass}>
                  <tr>
                    <th scope="col" rowSpan={2} className="px-4 py-3 text-left font-medium">Hours</th>
                    <th scope="colgroup" colSpan={3} className="px-4 pt-3 text-right font-medium">{longDate(date)}</th>
                    <th scope="colgroup" colSpan={3} className="px-4 pt-3 text-right font-medium">{longDate(compareDate)}</th>
                  </tr>
                  <tr>{['Auto', 'Manual', 'Total', 'Auto', 'Manual', 'Total'].map((label, index) => <th key={index} scope="col" className="px-4 pb-3 pt-1 text-right font-normal">{label}</th>)}</tr>
                </thead>
                <tbody>
                  {hours.map((row, index) => (
                    <tr key={row.hour} className={rowClass}><th scope="row" className={left}>{hourLabel(row.hour)}</th>{hourCells(report.current.hours?.[index])}{hourCells(report.compare.hours?.[index])}</tr>
                  ))}
                  <tr className="border-t border-[var(--mos-border)] bg-white/[0.03]"><th scope="row" className={`${left} text-[var(--mos-text)]`}>Total</th>{hourCells(totals(report.current.hours))}{hourCells(totals(report.compare.hours))}</tr>
                </tbody>
              </table>
            )}
          </DataTableFrame>
        </>
      )}
    </PageStack>
  );
}
