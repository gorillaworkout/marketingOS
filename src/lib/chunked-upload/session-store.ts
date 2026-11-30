import { appendFile, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { v4 as uuidv4 } from 'uuid';
import {
  UPLOAD_CHUNK_BYTES,
  MAX_UPLOAD_FILE_BYTES,
  UPLOAD_SESSION_TTL_MS,
  chunkTooLargeMessage,
  expectedChunkCount,
  fileTooLargeMessage,
} from './limits';

export class ChunkUploadError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'ChunkUploadError';
    this.status = status;
  }
}

export type UploadSessionMeta = {
  id: string;
  actorId: string;
  fileName: string;
  totalBytes: number;
  totalChunks: number;
  received: number[];
  createdAt: number;
  assembled: boolean;
};

function defaultRoot(): string {
  return process.env.CHUNKED_UPLOAD_ROOT || path.join(process.cwd(), 'data', 'upload-chunks');
}

function rootOf(options?: { rootDir?: string }): string {
  return options?.rootDir || defaultRoot();
}

function isSessionId(id: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);
}

function sessionDir(root: string, sessionId: string): string {
  if (!isSessionId(sessionId)) throw new ChunkUploadError(400, 'Invalid upload session');
  const resolvedRoot = path.resolve(root);
  const full = path.resolve(resolvedRoot, sessionId);
  if (!full.startsWith(resolvedRoot + path.sep)) throw new ChunkUploadError(400, 'Invalid upload session');
  return full;
}

function metaPath(dir: string): string {
  return path.join(dir, 'meta.json');
}

function chunkPath(dir: string, index: number): string {
  return path.join(dir, `chunk-${index}`);
}

function assembledPath(dir: string): string {
  return path.join(dir, 'assembled');
}

async function readMeta(dir: string): Promise<UploadSessionMeta> {
  try {
    return JSON.parse(await readFile(metaPath(dir), 'utf8')) as UploadSessionMeta;
  } catch {
    throw new ChunkUploadError(404, 'Upload session not found');
  }
}

async function writeMeta(dir: string, meta: UploadSessionMeta): Promise<void> {
  await writeFile(metaPath(dir), JSON.stringify(meta), 'utf8');
}

function assertOwner(meta: UploadSessionMeta, actorId: string): void {
  if (meta.actorId !== actorId) throw new ChunkUploadError(403, 'Upload session belongs to another user');
}

function sanitizeFileName(fileName: string): string {
  return (fileName.split(/[/\\]/).pop() || 'upload.bin').replace(/[\u0000-\u001f]/g, '').slice(0, 200) || 'upload.bin';
}

export async function openUploadSession(input: {
  actorId: string;
  fileName: string;
  totalBytes: number;
  totalChunks: number;
  rootDir?: string;
}): Promise<UploadSessionMeta> {
  const root = rootOf(input);
  await purgeStaleUploadSessions({ rootDir: root });
  const totalBytes = Number(input.totalBytes);
  const totalChunks = Number(input.totalChunks);
  if (!Number.isFinite(totalBytes) || totalBytes <= 0) throw new ChunkUploadError(400, 'The file is empty');
  if (totalBytes > MAX_UPLOAD_FILE_BYTES) throw new ChunkUploadError(413, fileTooLargeMessage());
  if (!Number.isInteger(totalChunks) || totalChunks !== expectedChunkCount(totalBytes)) {
    throw new ChunkUploadError(400, 'Chunk count does not match the file size');
  }
  await mkdir(root, { recursive: true });
  const id = uuidv4();
  const dir = sessionDir(root, id);
  await mkdir(dir, { recursive: true });
  const meta: UploadSessionMeta = {
    id,
    actorId: input.actorId,
    fileName: sanitizeFileName(input.fileName),
    totalBytes,
    totalChunks,
    received: [],
    createdAt: Date.now(),
    assembled: false,
  };
  await writeMeta(dir, meta);
  return meta;
}

export async function putUploadChunk(input: {
  sessionId: string;
  actorId: string;
  index: number;
  bytes: Buffer;
  rootDir?: string;
}): Promise<UploadSessionMeta> {
  const root = rootOf(input);
  const dir = sessionDir(root, input.sessionId);
  const meta = await readMeta(dir);
  assertOwner(meta, input.actorId);
  if (meta.assembled) throw new ChunkUploadError(409, 'Upload session is already assembled');
  const index = Number(input.index);
  if (!Number.isInteger(index) || index < 0 || index >= meta.totalChunks) {
    throw new ChunkUploadError(400, 'Chunk index is out of range');
  }
  const bytes = input.bytes;
  if (!bytes.length) throw new ChunkUploadError(400, 'The chunk is empty');
  if (bytes.length > UPLOAD_CHUNK_BYTES) throw new ChunkUploadError(413, chunkTooLargeMessage());
  const expectedLast = meta.totalBytes - UPLOAD_CHUNK_BYTES * (meta.totalChunks - 1);
  const expectedSize = index === meta.totalChunks - 1 ? expectedLast : Math.min(UPLOAD_CHUNK_BYTES, meta.totalBytes);
  if (bytes.length !== expectedSize) {
    throw new ChunkUploadError(400, `Chunk ${index} has the wrong size`);
  }
  if (meta.received.includes(index)) {
    throw new ChunkUploadError(409, `Chunk ${index} was already received`);
  }
  await writeFile(chunkPath(dir, index), bytes);
  meta.received = [...meta.received, index].sort((a, b) => a - b);
  await writeMeta(dir, meta);
  return meta;
}

export async function assembleUploadSession(input: {
  sessionId: string;
  actorId: string;
  rootDir?: string;
}): Promise<Buffer> {
  const root = rootOf(input);
  const dir = sessionDir(root, input.sessionId);
  const meta = await readMeta(dir);
  assertOwner(meta, input.actorId);
  if (meta.assembled) return readFile(assembledPath(dir));
  for (let index = 0; index < meta.totalChunks; index += 1) {
    if (!meta.received.includes(index)) {
      throw new ChunkUploadError(400, `Missing chunk ${index}`);
    }
  }
  const out = assembledPath(dir);
  await writeFile(out, Buffer.alloc(0));
  for (let index = 0; index < meta.totalChunks; index += 1) {
    await appendFile(out, await readFile(chunkPath(dir, index)));
  }
  const assembled = await readFile(out);
  if (assembled.byteLength !== meta.totalBytes) {
    await rm(out, { force: true });
    throw new ChunkUploadError(400, 'Assembled file size does not match the declared size');
  }
  meta.assembled = true;
  await writeMeta(dir, meta);
  await Promise.all(
    Array.from({ length: meta.totalChunks }, (_, index) => rm(chunkPath(dir, index), { force: true })),
  );
  return assembled;
}

export async function readAssembledUpload(input: {
  sessionId: string;
  actorId: string;
  rootDir?: string;
}): Promise<Buffer> {
  const root = rootOf(input);
  const dir = sessionDir(root, input.sessionId);
  const meta = await readMeta(dir);
  assertOwner(meta, input.actorId);
  if (!meta.assembled) return assembleUploadSession(input);
  try {
    return await readFile(assembledPath(dir));
  } catch {
    throw new ChunkUploadError(404, 'Upload session not found');
  }
}

export async function abortUploadSession(input: {
  sessionId: string;
  actorId: string;
  rootDir?: string;
}): Promise<void> {
  const root = rootOf(input);
  const dir = sessionDir(root, input.sessionId);
  try {
    const meta = await readMeta(dir);
    assertOwner(meta, input.actorId);
  } catch (error) {
    if (error instanceof ChunkUploadError && error.status === 404) return;
    throw error;
  }
  await rm(dir, { recursive: true, force: true });
}

export async function purgeStaleUploadSessions(input?: {
  rootDir?: string;
  maxAgeMs?: number;
  now?: number;
}): Promise<number> {
  const root = rootOf(input);
  const maxAgeMs = input?.maxAgeMs ?? UPLOAD_SESSION_TTL_MS;
  const now = input?.now ?? Date.now();
  let removed = 0;
  let entries: string[] = [];
  try {
    entries = await readdir(root);
  } catch {
    return 0;
  }
  for (const name of entries) {
    if (!isSessionId(name)) continue;
    const dir = path.join(root, name);
    try {
      const meta = await readMeta(dir);
      if (now - meta.createdAt <= maxAgeMs) continue;
      await rm(dir, { recursive: true, force: true });
      removed += 1;
    } catch {
      try {
        const info = await stat(dir);
        if (now - info.mtimeMs > maxAgeMs) {
          await rm(dir, { recursive: true, force: true });
          removed += 1;
        }
      } catch {
        // ignore unreadable entries
      }
    }
  }
  return removed;
}
