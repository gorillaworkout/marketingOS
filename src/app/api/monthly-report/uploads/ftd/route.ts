import { NextRequest, NextResponse } from 'next/server';
import { requireMonthlyReport } from '@/lib/monthly-report/service';
import { handleFtdUpload } from '@/lib/monthly-report/upload-handlers';
import { cleanupUploadSession, maybeHandleChunkAction, resolveUploadBuffer } from '@/lib/chunked-upload/http';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * Legacy FTD file import (admin only; daily FTD is normally entered by hand on
 * the Uploads page, see /api/monthly-report/ftd-daily). Account-level rows feed
 * the same-account cohort metrics. FTD upload (manual type choice): the monthly FTD report CSV (MONTHLY block) or a clean table with
 * Account, Type, Join Date, FTD Time, Amount. Upserts by Account.
 * Single-shot ≤ 25 MB or chunked up to 500 MB. Same query parameters as the onboarding upload.
 */
export async function POST(request: NextRequest) {
  const user = await requireMonthlyReport(request, { adminOnly: true });
  if (user instanceof NextResponse) return user;
  const chunked = await maybeHandleChunkAction(request, user.id);
  if (chunked) return chunked;
  const resolved = await resolveUploadBuffer(request, user.id);
  if (resolved instanceof NextResponse) return resolved;
  const { buffer, sessionId } = resolved;
  const response = await handleFtdUpload(user, buffer, request.nextUrl.searchParams);
  if (request.nextUrl.searchParams.get('mode') === 'commit' && response.ok) {
    await cleanupUploadSession(sessionId, user.id);
  }
  return response;
}
