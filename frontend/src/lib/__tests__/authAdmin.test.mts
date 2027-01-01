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
  it('never mentions removed messaging or legacy credential features in frontend source files', () => {
    const files = walkFiles(path.join(SRC_ROOT, 'src'));
    const blocked = new RegExp(
      ['whats', 'app'].join('') +
        '|' +
        ['wa', '\\.me'].join('') +
        '|' +
        ['pass', 'key'].join('') +
        '|' +
        ['web', 'authn'].join(''),
      'i'
    );
    for (const file of files) {
      if (file.includes('__tests__')) continue;
      const content = fs.readFileSync(file, 'utf8');
      assert.equal(
        blocked.test(content),
        false,
        `Found forbidden removed-feature wording in ${file}`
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

  it('keeps Account modal labeled, responsive, and equipped with PIN and session controls', () => {
    const src = fs.readFileSync(path.join(SRC_ROOT, 'src/components/AccountSettingsModal.tsx'), 'utf8');
    assert.match(src, /htmlFor="account-current-pin"/);
    assert.match(src, /htmlFor="account-new-pin"/);
    assert.match(src, /htmlFor="account-confirm-pin"/);
    assert.match(src, /logoutAllSessions/);
    assert.equal(src.includes('logoutWorkstation'), false, 'Single-browser Sign out lives in HeaderMenu only');
    assert.equal(/\bSign out\s*</.test(src), false, 'AccountSettingsModal must not duplicate the Sign out button');
    assert.match(src, /e\.key === 'Escape'/);
    assert.match(src, /useModalFocusTrap/);
    assert.match(src, /modal-surface/);
    assert.match(src, /modal-backdrop--exiting/);
    assert.equal(src.includes('modal-content'), false, 'Use .modal-surface instead of nonexistent .modal-content');
  });

  it('keeps Admin panel on 3 statuses (Waiting/Approved/Rejected) with delete controls and workspace choice', () => {
    const src = fs.readFileSync(path.join(SRC_ROOT, 'src/app/admin/page.tsx'), 'utf8');
    const modal = fs.readFileSync(path.join(SRC_ROOT, 'src/app/admin/AdminDeleteModal.tsx'), 'utf8');
    const panel = fs.readFileSync(path.join(SRC_ROOT, 'src/app/admin/AuditLogPanel.tsx'), 'utf8');
    const css = fs.readFileSync(path.join(SRC_ROOT, 'src/app/admin/admin.module.css'), 'utf8');
    assert.match(src, /adminSetUserRole/);
    assert.match(src, /adminLockUser/);
    assert.match(src, /Lock account/);
    assert.match(src, /Unlock account/);
    assert.match(src, /Make admin/);
    assert.match(src, /Remove admin/);
    assert.match(src, /tabBadge/);
    assert.match(src, /statusCounts\.waiting/);
    assert.match(src, /AuditLogPanel/);
    assert.match(panel, /detailFields/);
    assert.equal(panel.includes('formatAuditDetails'), false, 'Audit panel must not show raw key=value metadata details');
    assert.match(src, /role="tablist"/);
    assert.match(css, /flex:\s*0 0 auto;/);
    // 3 visible statuses only, no Disabled label in Admin UI
    assert.match(src, /label: 'Waiting'/);
    assert.match(src, /label: 'Approved'/);
    assert.match(src, /label: 'Rejected'/);
    assert.equal(src.includes("label: 'Disabled'"), false);
    assert.equal(src.includes('statusDisabled'), false);
    assert.match(src, /Delete request/);
    assert.match(src, /Delete user/);
    assert.match(src, /adminDeleteWorkspace/);
    assert.match(modal, /Keep workspace files/);
    assert.match(modal, /Delete workspace files/);
    assert.match(modal, /Delete workspace/);
    assert.match(modal, /role="alertdialog"/);
    // Ghost Notified feature removed & raw workspace IDs never rendered
    assert.equal(src.includes('Notified'), false);
    assert.equal(src.includes('notifiedAt'), false);
    assert.equal(css.includes('notifiedHint'), false);
    assert.equal(src.includes('{u.workspaceId'), false);
    assert.equal(src.includes('>{ws.id}<'), false);
    assert.equal(modal.includes('{user.workspaceId}'), false);
    assert.equal(modal.includes('{workspace.id}'), false);
    assert.match(src, /logoutWorkstation/);
    assert.match(src, /Sign out/);
    assert.match(css, /flex-wrap:\s*nowrap;/);
    assert.match(css, /\.actionApprove/);
    assert.match(css, /\.actionDanger/);
  });

  it('hides raw ws_ session ID in HeaderMenu and gates WorkPack counts until Vault sync finishes', () => {
    const headerMenu = fs.readFileSync(path.join(SRC_ROOT, 'src/components/HeaderMenu.tsx'), 'utf8');
    const workpack = fs.readFileSync(path.join(SRC_ROOT, 'src/components/WorkPackManifest.tsx'), 'utf8');
    assert.equal(headerMenu.includes('pdfpack_workstation_session_id'), false, 'HeaderMenu must not show raw ws_ session ID');
    assert.equal(headerMenu.includes('shortSessionId'), false, 'HeaderMenu must not render sliced ws_ ID');
    assert.equal(headerMenu.includes('header-menu-stats'), false, 'HeaderMenu stats block removed per Design Mode');
    assert.match(headerMenu, />About</);
    assert.match(workpack, /isSyncingWorkpack = !hasLoadedVault/);
    assert.match(workpack, /!isSyncingWorkpack && workpackSheets\.length > 0/);
    assert.match(workpack, /Syncing WorkPack/);
  });

  it('removes Lock completely and places a single Sign out action in HeaderMenu', () => {
    const headerMenu = fs.readFileSync(path.join(SRC_ROOT, 'src/components/HeaderMenu.tsx'), 'utf8');
    const accountModal = fs.readFileSync(path.join(SRC_ROOT, 'src/components/AccountSettingsModal.tsx'), 'utf8');
    const headerCss = fs.readFileSync(path.join(SRC_ROOT, 'src/app/styles/02-header-and-status.css'), 'utf8');
    const apiSrc = fs.readFileSync(path.join(SRC_ROOT, 'src/lib/api.ts'), 'utf8');

    // Lock completely removed from header menu and styles
    assert.equal(/\bLock\b/.test(headerMenu), false, 'HeaderMenu must not import or render Lock');
    assert.equal(/Lock workstation/i.test(headerMenu), false);
    assert.equal(headerMenu.includes('confirmDialog'), false, 'Unused confirmDialog import must be removed');
    assert.equal(headerCss.includes('.header-btn-lock'), false, 'Dead .header-btn-lock CSS must be removed');

    // Single icon+label Sign out action in HeaderMenu with loading/disabled handling
    const signOutMatches = headerMenu.match(/'Sign out'/g) ?? [];
    assert.equal(signOutMatches.length, 1, 'HeaderMenu must contain exactly one Sign out label');
    assert.match(headerMenu, /<LogOut\s+size=\{16\}/);
    assert.match(headerMenu, /disabled=\{signingOut\}/);
    assert.match(headerMenu, /aria-busy=\{signingOut\}/);
    assert.match(headerMenu, /Signing out…/);
    assert.match(headerMenu, /await logoutWorkstation\(\)/);

    // No duplicate standalone Sign out button in Account modal
    assert.equal(/>\s*Sign out\s*</.test(accountModal), false);
    assert.match(accountModal, /Sign out all devices/);

    // Disabled menu item styling matches hover/active guards
    assert.match(headerCss, /\.header-menu-item:disabled/);

    // logoutWorkstation revokes server-side, clears local session key, and redirects to /login in finally
    assert.match(apiSrc, /\/auth\/logout/);
    assert.match(apiSrc, /credentials:\s*'include'/);
    assert.match(apiSrc, /localStorage\.removeItem\('pdfpack_session_started_at'\)/);
    assert.match(apiSrc, /window\.location\.href\s*=\s*'\/login'/);
  });
});
