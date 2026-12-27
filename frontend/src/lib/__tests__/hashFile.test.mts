import test from 'node:test';
import assert from 'node:assert/strict';
import { computeFileSha256, isValidSha256Hex } from '../hashFile.ts';

test('isValidSha256Hex validates exact 64 hex character strings', () => {
  assert.equal(isValidSha256Hex('a'.repeat(64)), true);
  assert.equal(isValidSha256Hex('0123456789ABCDEF'.repeat(4)), true);
  assert.equal(isValidSha256Hex('  ' + 'f'.repeat(64) + '  '), true);
  assert.equal(isValidSha256Hex('a'.repeat(63)), false);
  assert.equal(isValidSha256Hex('a'.repeat(65)), false);
  assert.equal(isValidSha256Hex('z'.repeat(64)), false);
  assert.equal(isValidSha256Hex(''), false);
});

test('computeFileSha256 returns null safely when Worker/window are unavailable', async () => {
  const file = new File([new Uint8Array([37, 80, 68, 70, 45])], 'sample.pdf', {
    type: 'application/pdf',
  });
  const result = await computeFileSha256(file);
  assert.equal(result, null);
});
