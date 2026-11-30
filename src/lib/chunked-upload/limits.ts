/** Client-safe size rules for Settlement / Onboarding / CS workbook uploads. */

/** Max bytes per HTTP request body (single-shot file or one chunk). Keep under Next proxy (120mb) and nginx. */
export const UPLOAD_CHUNK_BYTES = 25 * 1024 * 1024;

/** Max bytes for one complete uploaded file after all chunks are assembled. */
export const MAX_UPLOAD_FILE_BYTES = 500 * 1024 * 1024;

export const MAX_UPLOAD_FILE_MB = 500;

/** How long an incomplete upload session may sit on disk before purge. */
export const UPLOAD_SESSION_TTL_MS = 60 * 60 * 1000;

export function fileTooLargeMessage(): string {
  return `The file is larger than ${MAX_UPLOAD_FILE_MB} MB`;
}

export function chunkTooLargeMessage(): string {
  return 'The chunk is larger than 25 MB';
}

export function expectedChunkCount(totalBytes: number): number {
  if (!Number.isFinite(totalBytes) || totalBytes <= 0) return 0;
  return Math.ceil(totalBytes / UPLOAD_CHUNK_BYTES);
}
