import { NextRequest, NextResponse } from 'next/server';
import { readUploadBody } from '@/lib/monthly-report/service';
import {
  ChunkUploadError,
  abortUploadSession,
  openUploadSession,
  putUploadChunk,
  readAssembledUpload,
} from './session-store';
import { expectedChunkCount } from './limits';

function errorResponse(error: unknown): NextResponse {
  if (error instanceof ChunkUploadError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  console.error('Chunked upload failed', error instanceof Error ? error.message : error);
  return NextResponse.json({ error: 'Upload failed' }, { status: 500 });
}

/**
 * Handles ?chunkAction=open|put|abort on the feature upload routes.
 * Returns a response when it handled the action; otherwise null.
 */
export async function maybeHandleChunkAction(
  request: NextRequest,
  actorId: string,
): Promise<NextResponse | null> {
  const action = request.nextUrl.searchParams.get('chunkAction');
  if (!action) return null;
  const params = request.nextUrl.searchParams;
  try {
    if (action === 'open') {
      const totalBytes = Number(params.get('totalBytes'));
      const totalChunks = Number(params.get('totalChunks') || expectedChunkCount(totalBytes));
      const meta = await openUploadSession({
        actorId,
        fileName: params.get('fileName') || 'upload.bin',
        totalBytes,
        totalChunks,
      });
      return NextResponse.json({ sessionId: meta.id, totalChunks: meta.totalChunks, totalBytes: meta.totalBytes });
    }
    if (action === 'put') {
      const sessionId = params.get('sessionId') || '';
      const index = Number(params.get('index'));
      const body = await readUploadBody(request);
      if (body instanceof NextResponse) return body;
      const meta = await putUploadChunk({ sessionId, actorId, index, bytes: body });
      return NextResponse.json({ ok: true, index, received: meta.received.length, totalChunks: meta.totalChunks });
    }
    if (action === 'abort') {
      const sessionId = params.get('sessionId') || '';
      await abortUploadSession({ sessionId, actorId });
      return NextResponse.json({ ok: true });
    }
    return NextResponse.json({ error: 'Unknown chunkAction' }, { status: 400 });
  } catch (error) {
    return errorResponse(error);
  }
}

/**
 * Resolve the upload bytes for preview/commit: either a chunked session or a single-shot body (≤ 25 MB).
 */
export async function resolveUploadBuffer(
  request: NextRequest,
  actorId: string,
): Promise<{ buffer: Buffer; sessionId: string | null } | NextResponse> {
  const sessionId = request.nextUrl.searchParams.get('sessionId');
  if (sessionId) {
    try {
      const buffer = await readAssembledUpload({ sessionId, actorId });
      return { buffer, sessionId };
    } catch (error) {
      return errorResponse(error);
    }
  }
  const body = await readUploadBody(request);
  if (body instanceof NextResponse) return body;
  return { buffer: body, sessionId: null };
}

export async function cleanupUploadSession(sessionId: string | null, actorId: string): Promise<void> {
  if (!sessionId) return;
  try {
    await abortUploadSession({ sessionId, actorId });
  } catch {
    // best-effort cleanup
  }
}

