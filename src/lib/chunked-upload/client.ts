import {
  UPLOAD_CHUNK_BYTES,
  MAX_UPLOAD_FILE_BYTES,
  fileTooLargeMessage,
} from './limits';
import { planUploadChunks, shouldChunkUpload } from './plan';

export type FileUploader = {
  /** POST preview/commit (and any other mode) against the feature upload endpoint. */
  post: (query: Record<string, string>) => Promise<Response>;
  /** Best-effort abort of a chunked session. */
  abort: () => Promise<void>;
};

function jsonError(status: number, error: string): Response {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/**
 * Upload helper for Settlement / Onboarding / CS.
 * Files ≤ 25 MB keep the existing single-shot POST.
 * Larger files (up to 500 MB) open a session, PUT ~25 MB chunks once, then reuse sessionId for preview + commit.
 */
export function createFileUploader(file: File, endpoint: string): FileUploader {
  let sessionId: string | null = null;
  let chunksReady = false;

  async function ensureChunks(): Promise<string | null> {
    if (!shouldChunkUpload(file.size)) return null;
    if (sessionId && chunksReady) return sessionId;

    let plan;
    try {
      plan = planUploadChunks(file.size);
    } catch (error) {
      throw error instanceof Error ? error : new Error(fileTooLargeMessage());
    }

    const openParams = new URLSearchParams({
      chunkAction: 'open',
      fileName: file.name,
      totalBytes: String(plan.totalBytes),
      totalChunks: String(plan.totalChunks),
    });
    const openResponse = await fetch(`${endpoint}?${openParams}`, { method: 'POST' });
    const openBody = await openResponse.json().catch(() => ({})) as { sessionId?: string; error?: string };
    if (!openResponse.ok || !openBody.sessionId) {
      throw new Error(openBody.error || `Could not start the upload (${openResponse.status})`);
    }
    sessionId = openBody.sessionId;

    try {
      for (const slice of plan.chunks) {
        const blob = file.slice(slice.start, slice.end);
        const putParams = new URLSearchParams({
          chunkAction: 'put',
          sessionId,
          index: String(slice.index),
          fileName: file.name,
        });
        const putResponse = await fetch(`${endpoint}?${putParams}`, {
          method: 'POST',
          body: blob,
          headers: { 'Content-Type': 'application/octet-stream' },
        });
        if (!putResponse.ok) {
          const putBody = await putResponse.json().catch(() => ({})) as { error?: string };
          throw new Error(putBody.error || `Chunk ${slice.index} failed (${putResponse.status})`);
        }
      }
      chunksReady = true;
      return sessionId;
    } catch (error) {
      await abort();
      throw error;
    }
  }

  async function post(query: Record<string, string>): Promise<Response> {
    if (file.size <= 0) return jsonError(400, 'The file is empty');
    if (file.size > MAX_UPLOAD_FILE_BYTES) return jsonError(413, fileTooLargeMessage());

    if (!shouldChunkUpload(file.size)) {
      const params = new URLSearchParams(query);
      return fetch(`${endpoint}?${params}`, {
        method: 'POST',
        body: file,
        headers: { 'Content-Type': 'application/octet-stream' },
      });
    }

    try {
      const sid = await ensureChunks();
      const params = new URLSearchParams({ ...query, sessionId: sid || '' });
      return fetch(`${endpoint}?${params}`, { method: 'POST' });
    } catch (error) {
      const message = error instanceof Error && error.message ? error.message : 'Upload failed';
      return jsonError(400, message);
    }
  }

  async function abort(): Promise<void> {
    if (!sessionId) return;
    const id = sessionId;
    sessionId = null;
    chunksReady = false;
    const params = new URLSearchParams({ chunkAction: 'abort', sessionId: id });
    await fetch(`${endpoint}?${params}`, { method: 'POST' }).catch(() => undefined);
  }

  return { post, abort };
}

export { UPLOAD_CHUNK_BYTES, MAX_UPLOAD_FILE_BYTES, fileTooLargeMessage, shouldChunkUpload };
