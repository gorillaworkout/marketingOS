import {
  UPLOAD_CHUNK_BYTES,
  MAX_UPLOAD_FILE_BYTES,
  expectedChunkCount,
  fileTooLargeMessage,
} from './limits';

export type UploadChunkSlice = { index: number; start: number; end: number };

export type UploadChunkPlan = {
  totalBytes: number;
  totalChunks: number;
  chunks: UploadChunkSlice[];
};

export function shouldChunkUpload(totalBytes: number): boolean {
  return totalBytes > UPLOAD_CHUNK_BYTES;
}

/** Build byte ranges for a file. Throws if the complete file is over the 500 MB cap. */
export function planUploadChunks(totalBytes: number): UploadChunkPlan {
  if (!Number.isFinite(totalBytes) || totalBytes <= 0) {
    throw new Error('The file is empty');
  }
  if (totalBytes > MAX_UPLOAD_FILE_BYTES) {
    throw new Error(fileTooLargeMessage());
  }
  const totalChunks = expectedChunkCount(totalBytes);
  const chunks: UploadChunkSlice[] = [];
  for (let index = 0; index < totalChunks; index += 1) {
    const start = index * UPLOAD_CHUNK_BYTES;
    const end = Math.min(totalBytes, start + UPLOAD_CHUNK_BYTES);
    chunks.push({ index, start, end });
  }
  return { totalBytes, totalChunks, chunks };
}
