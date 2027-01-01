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

  it('uses design tokens with zero raw hex colors in admin and account CSS modules', () => {
    const cssFiles = [
      path.join(SRC_ROOT, 'src/app/admin/admin.module.css'),
      path.join(SRC_ROOT, 'src/components/AccountSettingsModal.module.css'),
    ];
    for (const file of cssFiles) {
      const content = fs.readFileSync(file, 'utf8');
      assert.equal(/#[0-9A-Fa-f]{3,8}\b/.test(content), false, `Found raw hex color in ${file}`);
      assert.match(content, /prefers-reduced-motion:\s*reduce/, `Missing reduced-motion guard in ${file}`);
    }
  });

  it('keeps Account modal labeled, responsive, and equipped with session controls', () => {
    const src = fs.readFileSync(path.join(SRC_ROOT, 'src/components/AccountSettingsModal.tsx'), 'utf8');
    assert.match(src, /htmlFor="account-current-pin"/);
    assert.match(src, /htmlFor="account-new-pin"/);
    assert.match(src, /htmlFor="account-confirm-pin"/);
    assert.match(src, /logoutAllSessions/);
    assert.match(src, /logoutWorkstation/);
    assert.match(src, /e\.key === 'Escape'/);
    assert.match(src, /useModalFocusTrap/);
    assert.match(src, /modal-surface/);
    assert.match(src, /modal-backdrop--exiting/);
    assert.equal(src.includes('modal-content'), false, 'Use .modal-surface instead of nonexistent .modal-content');
  });

  it('keeps Admin panel equipped with masked WhatsApp settings, role controls, and audit details', () => {
    const src = fs.readFileSync(path.join(SRC_ROOT, 'src/app/admin/page.tsx'), 'utf8');
    const panel = fs.readFileSync(path.join(SRC_ROOT, 'src/app/admin/AuditLogPanel.tsx'), 'utf8');
    const css = fs.readFileSync(path.join(SRC_ROOT, 'src/app/admin/admin.module.css'), 'utf8');
    assert.match(src, /whatsappNotifyMasked/);
    assert.match(src, /adminTestNotify/);
    assert.match(src, /clearWhatsappNotifyNumber/);
    assert.match(src, /adminSetUserRole/);
    assert.match(src, /Make admin/);
    assert.match(src, /Remove admin/);
    assert.match(src, /AuditLogPanel/);
    assert.match(panel, /formatAuditDetails/);
    assert.match(src, /role="tablist"/);
    assert.match(css, /flex:\s*0 0 auto;/);
  });
});
