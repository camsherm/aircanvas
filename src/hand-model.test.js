import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verifyHandModel } from './hand-model.js';

test('missing or oversized models never reach the file reader', async () => {
  await assert.rejects(verifyHandModel(null), /Hand Landmarker/);
  const file = { size: 10_000_000, arrayBuffer: () => assert.fail('read oversized file') };
  await assert.rejects(verifyHandModel(file), /Hand Landmarker/);
});

test('rejects incorrect model contents even when the length matches', async () => {
  await assert.rejects(verifyHandModel(new Blob([new Uint8Array(7_819_105)])), /Hand Landmarker/);
});
