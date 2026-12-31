import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const SRC_ROOT = path.resolve(import.meta.dirname, '../../..');

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full));
    } else if (/\.(ts|tsx|mts|css|json)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

describe('auth & admin frontend guardrails', () => {
  it('never exposes the admin WhatsApp number in frontend source files', () => {
    const forbiddenDigits = ['972208', '9585'].join('');
    const files = walkFiles(path.join(SRC_ROOT, 'src'));
    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      assert.equal(
        content.includes(forbiddenDigits),
        false,
        `Found forbidden phone digits in ${file}`
      );
    }
  });

  it('never stores session JWT tokens in localStorage', () => {
    const authFiles = [
      path.join(SRC_ROOT, 'src/lib/apiAuth.ts'),
      path.join(SRC_ROOT, 'src/app/login/page.tsx'),
      path.join(SRC_ROOT, 'src/app/admin/page.tsx'),
      path.join(SRC_ROOT, 'src/components/AccountSettingsModal.tsx'),
    ];
    for (const file of authFiles) {
      const content = fs.readFileSync(file, 'utf8');
      assert.equal(
        /localStorage\.setItem\([^)]*(token|jwt|session_token|pin)/i.test(content),
        false,
        `Unexpected token/PIN written to localStorage in ${file}`
      );
    }
  });

  it('guards passkey APIs behind window.PublicKeyCredential check', () => {
    const src = fs.readFileSync(path.join(SRC_ROOT, 'src/lib/apiAuth.ts'), 'utf8');
    assert.match(src, /typeof window !== 'undefined'/);
    assert.match(src, /window\.PublicKeyCredential !== 'undefined'/);
    assert.match(src, /navigator\.credentials !== 'undefined'/);
  });
});
