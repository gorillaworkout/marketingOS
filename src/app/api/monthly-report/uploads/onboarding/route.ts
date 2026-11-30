import { NextRequest, NextResponse } from 'next/server';
import { requireMonthlyReport } from '@/lib/monthly-report/service';
import { handleOnboardingUpload } from '@/lib/monthly-report/upload-handlers';
import { cleanupUploadSession, maybeHandleChunkAction, resolveUploadBuffer } from '@/lib/chunked-upload/http';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * Onboarding export upload (manual type choice). Body = the raw .xlsx/.csv file (≤ 25 MB),
 * or a chunked session up to 500 MB (?sessionId= / ?chunkAction=).
 * ?mode=preview (default) validates and compares with stored rows; ?mode=commit inserts the
 * events that are not stored yet (key: Document ID + event time + Steps) and skips duplicates.
 * ?fileName= is the original name; ?offset= is the export's UTC offset (default +07:00 WIB).
 */
export async function POST(request: NextRequest) {
  const user = await requireMonthlyReport(request, { upload: true });
  if (user instanceof NextResponse) return user;
  const chunked = await maybeHandleChunkAction(request, user.id);
  if (chunked) return chunked;
  const resolved = await resolveUploadBuffer(request, user.id);
  if (resolved instanceof NextResponse) return resolved;
  const { buffer, sessionId } = resolved;
  const response = await handleOnboardingUpload(user, buffer, request.nextUrl.searchParams);
  if (request.nextUrl.searchParams.get('mode') === 'commit' && response.ok) {
    await cleanupUploadSession(sessionId, user.id);
  }
  return response;
}
