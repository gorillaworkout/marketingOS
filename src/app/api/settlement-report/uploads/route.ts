import { NextRequest, NextResponse } from 'next/server';
import { pageCount, parseUploadHistoryQuery } from '@/lib/monthly-report/upload-history';
import { requireSettlementReport, settlementPermissions } from '@/lib/settlement/service';
import { SETTLEMENT_KIND_LABELS } from '@/lib/settlement/detect';
import { handleSettlementUpload } from '@/lib/settlement/upload-handlers';
import { loadDealsHistoryThrough } from '@/lib/settlement/report-data';
import { listSettlementUploadsPage, loadSettlementCoverage } from '@/lib/settlement/store';
import { cleanupUploadSession, maybeHandleChunkAction, resolveUploadBuffer } from '@/lib/chunked-upload/http';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * Settlement upload history. Settlement kinds only.
 * ?page=1&pageSize=25&kind=settlement_crm_deposit|settlement_crm_withdrawal|settlement_mt5_dw|settlement_ftd
 */
export async function GET(request: NextRequest) {
  const user = await requireSettlementReport(request, { upload: true });
  if (user instanceof NextResponse) return user;
  const filter = parseUploadHistoryQuery(request.nextUrl.searchParams);
  const [history, coverage, dealsHistoryThrough] = await Promise.all([
    listSettlementUploadsPage(filter),
    loadSettlementCoverage(),
    loadDealsHistoryThrough(),
  ]);
  return NextResponse.json({
    ...history,
    pageCount: pageCount(history.total, history.pageSize),
    coverage,
    dealsHistoryThrough,
    labels: SETTLEMENT_KIND_LABELS,
    permissions: settlementPermissions(user),
  }, { headers: { 'Cache-Control': 'no-store' } });
}

/**
 * Settlement upload (CRM deposit / CRM withdrawal / MT5 D&W / Dealing FTD), detected by content.
 * Single-shot body ≤ 25 MB, or chunked session up to 500 MB (?sessionId= / ?chunkAction=).
 * mode=preview (default) or mode=commit&expect=<kind shown in the preview>.
 * MT5 Deals History stays on /api/settlement-report/deals-history (unchanged).
 */
export async function POST(request: NextRequest) {
  const user = await requireSettlementReport(request, { upload: true });
  if (user instanceof NextResponse) return user;
  const chunked = await maybeHandleChunkAction(request, user.id);
  if (chunked) return chunked;
  const resolved = await resolveUploadBuffer(request, user.id);
  if (resolved instanceof NextResponse) return resolved;
  const { buffer, sessionId } = resolved;
  const response = await handleSettlementUpload(user, buffer, request.nextUrl.searchParams);
  if (request.nextUrl.searchParams.get('mode') === 'commit' && response.ok) {
    await cleanupUploadSession(sessionId, user.id);
  }
  return response;
}
