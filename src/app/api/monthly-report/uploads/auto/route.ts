import { NextRequest, NextResponse } from 'next/server';
import { FTD_IS_MANUAL_MESSAGE, autoUploadAction, detectUploadKind } from '@/lib/monthly-report/detect';
import { requireMonthlyReport } from '@/lib/monthly-report/service';
import {
  handleOnboardingSummaryUpload, handleOnboardingUpload, handleUserApprovedUpload,
} from '@/lib/monthly-report/upload-handlers';
import { cleanupUploadSession, maybeHandleChunkAction, resolveUploadBuffer } from '@/lib/chunked-upload/http';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * Auto-detect upload. Sniffs the file header, then runs the matching upload
 * handler (classic onboarding, daily summary, or user_approved). Every response
 * carries `detectedKind` / `detectedLabel` so the preview shows the type.
 * Single-shot body ≤ 25 MB, or chunked session up to 500 MB (?sessionId= / ?chunkAction=).
 * FTD is entered manually per day (/api/monthly-report/ftd-daily), so a
 * detected FTD file returns 400 with `ftdManual: true` and FTD_IS_MANUAL_MESSAGE
 * (admins can still import the legacy FTD CSV via "Choose type manually").
 * On commit, `?expect=` (the type shown in the preview) must match the detected
 * type, so a different file can't be saved by mistake.
 */
export async function POST(request: NextRequest) {
  const user = await requireMonthlyReport(request, { upload: true });
  if (user instanceof NextResponse) return user;
  const chunked = await maybeHandleChunkAction(request, user.id);
  if (chunked) return chunked;
  const resolved = await resolveUploadBuffer(request, user.id);
  if (resolved instanceof NextResponse) return resolved;
  const { buffer, sessionId } = resolved;
  const params = request.nextUrl.searchParams;

  const detected = detectUploadKind(buffer);
  if (!detected.ok) {
    return NextResponse.json({ ok: false, detectedKind: null, error: detected.error, hints: detected.hints, expected: detected.expected }, { status: 400 });
  }
  if (autoUploadAction(detected) === 'ftd-manual') {
    return NextResponse.json({ ok: false, detectedKind: detected.kind, detectedLabel: detected.label, ftdManual: true, error: FTD_IS_MANUAL_MESSAGE }, { status: 400 });
  }
  const expect = params.get('expect');
  if (params.get('mode') === 'commit' && expect && expect !== detected.kind) {
    return NextResponse.json({ ok: false, detectedKind: detected.kind, error: `The file was detected as ${detected.label}, not ${expect}. Preview it again.` }, { status: 409 });
  }
  const extra = { detectedKind: detected.kind, detectedLabel: detected.label };
  const response = detected.kind === 'onboarding_summary'
    ? await handleOnboardingSummaryUpload(user, buffer, params, extra)
    : detected.kind === 'user_approved'
      ? await handleUserApprovedUpload(user, buffer, params, extra)
      : await handleOnboardingUpload(user, buffer, params, extra);
  if (params.get('mode') === 'commit' && response.ok) {
    await cleanupUploadSession(sessionId, user.id);
  }
  return response;
}
