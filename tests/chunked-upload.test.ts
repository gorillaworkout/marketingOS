import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  UPLOAD_CHUNK_BYTES,
  MAX_UPLOAD_FILE_BYTES,
  expectedChunkCount,
  fileTooLargeMessage,
} from '../src/lib/chunked-upload/limits';
import {
  ChunkUploadError,
  openUploadSession,
  putUploadChunk,
  assembleUploadSession,
  abortUploadSession,
  purgeStaleUploadSessions,
  readAssembledUpload,
} from '../src/lib/chunked-upload/session-store';
import { planUploadChunks, shouldChunkUpload } from '../src/lib/chunked-upload/plan';
import { MAX_UPLOAD_BYTES as ONBOARDING_SELECT_MAX, selectUploadFiles } from '../src/lib/monthly-report/multi-file-upload';

async function withRoot<T>(fn: (root: string) => Promise<T>): Promise<T> {
  const root = await mkdtemp(path.join(tmpdir(), 'chunk-upload-'));
  try {
    return await fn(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test('expectedChunkCount covers exact boundaries', () => {
  assert.equal(expectedChunkCount(1), 1);
  assert.equal(expectedChunkCount(UPLOAD_CHUNK_BYTES), 1);
  assert.equal(expectedChunkCount(UPLOAD_CHUNK_BYTES + 1), 2);
  assert.equal(expectedChunkCount(MAX_UPLOAD_FILE_BYTES), Math.ceil(MAX_UPLOAD_FILE_BYTES / UPLOAD_CHUNK_BYTES));
});

test('planUploadChunks rejects files over 500 MB and plans 25 MB slices', () => {
  assert.equal(shouldChunkUpload(UPLOAD_CHUNK_BYTES), false);
  assert.equal(shouldChunkUpload(UPLOAD_CHUNK_BYTES + 1), true);
  assert.throws(() => planUploadChunks(MAX_UPLOAD_FILE_BYTES + 1), /500 MB/);
  const plan = planUploadChunks(UPLOAD_CHUNK_BYTES * 2 + 100);
  assert.equal(plan.totalChunks, 3);
  assert.deepEqual(plan.chunks[0], { index: 0, start: 0, end: UPLOAD_CHUNK_BYTES });
  assert.equal(plan.chunks[1].start, UPLOAD_CHUNK_BYTES);
  assert.equal(plan.chunks[2].end, UPLOAD_CHUNK_BYTES * 2 + 100);
  assert.ok(plan.chunks.every(c => c.end - c.start <= UPLOAD_CHUNK_BYTES));
});

test('openUploadSession rejects a file over 500 MB', async () => {
  await withRoot(async root => {
    await assert.rejects(
      () => openUploadSession({
        rootDir: root,
        actorId: 'user-1',
        fileName: 'huge.xlsx',
        totalBytes: MAX_UPLOAD_FILE_BYTES + 1,
        totalChunks: expectedChunkCount(MAX_UPLOAD_FILE_BYTES + 1),
      }),
      (err: unknown) => err instanceof ChunkUploadError && err.status === 413 && err.message === fileTooLargeMessage(),
    );
  });
});

test('openUploadSession rejects a mismatched chunk count', async () => {
  await withRoot(async root => {
    await assert.rejects(
      () => openUploadSession({
        rootDir: root,
        actorId: 'user-1',
        fileName: 'a.xlsx',
        totalBytes: UPLOAD_CHUNK_BYTES + 10,
        totalChunks: 1,
      }),
      (err: unknown) => err instanceof ChunkUploadError && err.status === 400,
    );
  });
});

test('chunks assemble to the original bytes; out-of-order puts are fine', async () => {
  await withRoot(async root => {
    const payload = Buffer.alloc(UPLOAD_CHUNK_BYTES + 123, 7);
    payload[0] = 1;
    payload[UPLOAD_CHUNK_BYTES] = 2;
    payload[payload.length - 1] = 3;
    const session = await openUploadSession({
      rootDir: root,
      actorId: 'user-1',
      fileName: 'big.bin',
      totalBytes: payload.length,
      totalChunks: expectedChunkCount(payload.length),
    });
    const second = payload.subarray(UPLOAD_CHUNK_BYTES);
    const first = payload.subarray(0, UPLOAD_CHUNK_BYTES);
    await putUploadChunk({ rootDir: root, sessionId: session.id, actorId: 'user-1', index: 1, bytes: second });
    await putUploadChunk({ rootDir: root, sessionId: session.id, actorId: 'user-1', index: 0, bytes: first });
    const assembled = await assembleUploadSession({ rootDir: root, sessionId: session.id, actorId: 'user-1' });
    assert.equal(assembled.byteLength, payload.length);
    assert.deepEqual(assembled, payload);
    const again = await readAssembledUpload({ rootDir: root, sessionId: session.id, actorId: 'user-1' });
    assert.deepEqual(again, payload);
  });
});

test('assemble rejects missing chunks', async () => {
  await withRoot(async root => {
    const totalBytes = UPLOAD_CHUNK_BYTES + 50;
    const session = await openUploadSession({
      rootDir: root,
      actorId: 'user-1',
      fileName: 'gap.bin',
      totalBytes,
      totalChunks: 2,
    });
    await putUploadChunk({
      rootDir: root,
      sessionId: session.id,
      actorId: 'user-1',
      index: 0,
      bytes: Buffer.alloc(UPLOAD_CHUNK_BYTES, 1),
    });
    await assert.rejects(
      () => assembleUploadSession({ rootDir: root, sessionId: session.id, actorId: 'user-1' }),
      (err: unknown) => err instanceof ChunkUploadError && err.status === 400 && /missing chunk/i.test(err.message),
    );
  });
});

test('putUploadChunk rejects an oversized chunk and a foreign actor', async () => {
  await withRoot(async root => {
    const session = await openUploadSession({
      rootDir: root,
      actorId: 'owner',
      fileName: 'a.bin',
      totalBytes: UPLOAD_CHUNK_BYTES + 1,
      totalChunks: 2,
    });
    await assert.rejects(
      () => putUploadChunk({
        rootDir: root,
        sessionId: session.id,
        actorId: 'owner',
        index: 0,
        bytes: Buffer.alloc(UPLOAD_CHUNK_BYTES + 1),
      }),
      (err: unknown) => err instanceof ChunkUploadError && err.status === 413,
    );
    await assert.rejects(
      () => putUploadChunk({
        rootDir: root,
        sessionId: session.id,
        actorId: 'other',
        index: 0,
        bytes: Buffer.alloc(10),
      }),
      (err: unknown) => err instanceof ChunkUploadError && err.status === 403,
    );
  });
});

test('abortUploadSession removes the session directory', async () => {
  await withRoot(async root => {
    const session = await openUploadSession({
      rootDir: root,
      actorId: 'user-1',
      fileName: 'a.bin',
      totalBytes: 10,
      totalChunks: 1,
    });
    await putUploadChunk({
      rootDir: root,
      sessionId: session.id,
      actorId: 'user-1',
      index: 0,
      bytes: Buffer.alloc(10, 9),
    });
    await abortUploadSession({ rootDir: root, sessionId: session.id, actorId: 'user-1' });
    await assert.rejects(
      () => readAssembledUpload({ rootDir: root, sessionId: session.id, actorId: 'user-1' }),
      (err: unknown) => err instanceof ChunkUploadError && err.status === 404,
    );
  });
});

test('purgeStaleUploadSessions deletes old sessions and keeps fresh ones', async () => {
  await withRoot(async root => {
    const fresh = await openUploadSession({
      rootDir: root,
      actorId: 'user-1',
      fileName: 'fresh.bin',
      totalBytes: 4,
      totalChunks: 1,
    });
    const staleId = '00000000-0000-4000-8000-000000000099';
    const staleDir = path.join(root, staleId);
    await mkdir(staleDir, { recursive: true });
    await writeFile(path.join(staleDir, 'meta.json'), JSON.stringify({
      id: staleId,
      actorId: 'user-1',
      fileName: 'stale.bin',
      totalBytes: 4,
      totalChunks: 1,
      received: [],
      createdAt: Date.now() - 3 * 60 * 60 * 1000,
      assembled: false,
    }));
    await writeFile(path.join(staleDir, 'chunk-0'), Buffer.from('old'));
    const removed = await purgeStaleUploadSessions({ rootDir: root, maxAgeMs: 60 * 60 * 1000 });
    assert.equal(removed, 1);
    await assert.rejects(() => readFile(path.join(staleDir, 'meta.json')));
    await putUploadChunk({
      rootDir: root,
      sessionId: fresh.id,
      actorId: 'user-1',
      index: 0,
      bytes: Buffer.from('okay'),
    });
    const buf = await assembleUploadSession({ rootDir: root, sessionId: fresh.id, actorId: 'user-1' });
    assert.deepEqual(buf, Buffer.from('okay'));
  });
});

test('onboarding selectUploadFiles allows up to 500 MB and rejects above that', () => {
  assert.equal(ONBOARDING_SELECT_MAX, MAX_UPLOAD_FILE_BYTES);
  const ok = selectUploadFiles([], [{ name: 'big.xlsx', size: MAX_UPLOAD_FILE_BYTES }]);
  assert.equal(ok.accepted.length, 1);
  const bad = selectUploadFiles([], [{ name: 'too-big.xlsx', size: MAX_UPLOAD_FILE_BYTES + 1 }]);
  assert.deepEqual(bad.rejected[0], { name: 'too-big.xlsx', reason: 'Larger than 500 MB' });
});
