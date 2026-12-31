import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const TOKENS_CSS = path.resolve(import.meta.dirname, '../../app/styles/01-base-tokens.css');
const BUTTON_TSX = path.resolve(import.meta.dirname, '../../components/ui/Button.tsx');

function hexToLum(hex: string): number {
  const clean = hex.replace('#', '');
  const rgb = [0, 2, 4].map((i) => {
    const c = parseInt(clean.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

function contrastRatio(a: string, b: string): number {
  const [l1, l2] = [hexToLum(a), hexToLum(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

describe('shared button tokens and Button component contract', () => {
  const css = fs.readFileSync(TOKENS_CSS, 'utf8');
  const tsx = fs.readFileSync(BUTTON_TSX, 'utf8');

  it('defines required --btn-* tokens with valid geometry', () => {
    assert.match(css, /--btn-gap:\s*8px;/);
    assert.match(css, /--btn-gap-sm:\s*6px;/);
    assert.match(css, /--btn-pad:\s*10px 16px;/);
    assert.match(css, /--btn-pad-sm:\s*8px 14px;/);
    assert.match(css, /--btn-radius:\s*var\(--radius-sm\);/);
    assert.match(css, /--btn-radius-pill:\s*var\(--radius-full\);/);
    assert.match(css, /--btn-border:\s*var\(--border-control\);/);
    assert.match(css, /--btn-icon-size:\s*16px;/);
    assert.match(css, /--btn-icon-stroke:\s*1\.75;/);
  });

  it('ensures --border-control meets WCAG >=3:1 contrast on white and canvas', () => {
    const borderMatch = css.match(/--border-control:\s*(#[0-9A-Fa-f]{6});/);
    const canvasMatch = css.match(/--canvas:\s*(#[0-9A-Fa-f]{6});/);
    assert.ok(borderMatch, '--border-control hex missing');
    assert.ok(canvasMatch, '--canvas hex missing');
    assert.ok(contrastRatio(borderMatch[1], '#FFFFFF') >= 3, 'border contrast on white < 3:1');
    assert.ok(contrastRatio(borderMatch[1], canvasMatch[1]) >= 3, 'border contrast on canvas < 3:1');
  });

  it('applies inline-flex, center, line-height: 1, and --btn-border to shared button classes', () => {
    for (const cls of ['.btn-primary', '.btn-secondary', '.btn-ghost', '.btn-muted']) {
      const m = css.match(new RegExp(`^\\${cls}\\s*\\{([^}]+)\\}`, 'm'));
      assert.ok(m, `Missing ${cls} rule`);
      const body = m[1];
      assert.match(body, /display:\s*inline-flex;/, `${cls} must use inline-flex`);
      assert.match(body, /align-items:\s*center;/, `${cls} must center align items`);
      assert.match(body, /justify-content:\s*center;/, `${cls} must center justify content`);
      assert.match(body, /line-height:\s*1;/, `${cls} must use line-height: 1`);
      if (cls === '.btn-secondary' || cls === '.btn-ghost') {
        assert.match(body, /border:\s*1px solid var\(--btn-border\);/, `${cls} must use --btn-border`);
      }
    }
  });

  it('renders a native button and marks leading/trailing icons aria-hidden', () => {
    assert.match(tsx, /<button\b/);
    assert.match(tsx, /type\s*=\s*'button'/);
    assert.match(tsx, /'aria-hidden':\s*true/);
    assert.match(tsx, /extraProps\.size\s*=\s*16/);
    assert.match(tsx, /extraProps\.strokeWidth\s*=\s*1\.75/);
  });
});
