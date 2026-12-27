import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTusFingerprint,
  clearSavedTusUploadUrl,
  getSavedTusUploadUrl,
  saveTusUploadUrl,
  TUS_CHUNK_SIZE,
} from '../tusUpload.ts';

test('buildTusFingerprint keys deterministically by name, size, and lastModified', () => {
  const fp1 = buildTusFingerprint({ name: 'a.pdf', size: 1024, lastModified: 1700000000 });
  const fp2 = buildTusFingerprint({ name: 'a.pdf', size: 1024, lastModified: 1700000000 });
  const fp3 = buildTusFingerprint({ name: 'a.pdf', size: 2048, lastModified: 1700000000 });
  assert.equal(fp1, fp2);
  assert.notEqual(fp1, fp3);
  assert.equal(TUS_CHUNK_SIZE, 16 * 1024 * 1024);
});

test('tus localStorage helpers degrade safely when window is unavailable', () => {
  assert.equal(getSavedTusUploadUrl('missing'), null);
  saveTusUploadUrl('missing', 'http://example/tus/1');
  clearSavedTusUploadUrl('missing');
});
