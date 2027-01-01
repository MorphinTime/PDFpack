import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildVerificationSummary,
  classifyHostOrigin,
  getTrustSummary,
} from '../trustStatus.ts';

describe('classifyHostOrigin', () => {
  it('detects loopback hosts', () => {
    assert.equal(classifyHostOrigin('localhost'), 'loopback');
    assert.equal(classifyHostOrigin('LOCALHOST.'), 'loopback');
    assert.equal(classifyHostOrigin('127.0.0.1'), 'loopback');
    assert.equal(classifyHostOrigin('127.0.1.1'), 'loopback');
    assert.equal(classifyHostOrigin('::1'), 'loopback');
    assert.equal(classifyHostOrigin('[::1]'), 'loopback');
  });

  it('detects private LAN addresses and local domains', () => {
    assert.equal(classifyHostOrigin('10.0.0.5'), 'lan');
    assert.equal(classifyHostOrigin('172.16.0.10'), 'lan');
    assert.equal(classifyHostOrigin('172.31.255.1'), 'lan');
    assert.equal(classifyHostOrigin('192.168.1.42'), 'lan');
    assert.equal(classifyHostOrigin('169.254.1.2'), 'lan');
    assert.equal(classifyHostOrigin('pdfpack.local'), 'lan');
    assert.equal(classifyHostOrigin('server.lan'), 'lan');
    assert.equal(classifyHostOrigin('vault.internal'), 'lan');
    assert.equal(classifyHostOrigin('[fd00::1]'), 'lan');
  });

  it('treats public domains and non-private IPs as remote', () => {
    assert.equal(classifyHostOrigin('pdfpack.example.com'), 'remote');
    assert.equal(classifyHostOrigin('172.15.0.1'), 'remote');
    assert.equal(classifyHostOrigin('172.32.0.1'), 'remote');
    assert.equal(classifyHostOrigin('8.8.8.8'), 'remote');
    assert.equal(classifyHostOrigin(''), 'remote');
  });
});

describe('getTrustSummary', () => {
  it('reports success tone on loopback with airgap enabled', () => {
    const res = getTrustSummary({ hostname: 'localhost', airgapMode: true });
    assert.equal(res.scope, 'loopback');
    assert.equal(res.tone, 'success');
    assert.equal(res.shortLabel, 'Air-gapped · This computer');
    assert.equal(res.airgapLabel, 'Enabled');
    assert.equal(res.caveat, null);
  });

  it('reports neutral tone on remote host even when airgap is enabled', () => {
    const res = getTrustSummary({ hostname: 'docs.company.com', airgapMode: true });
    assert.equal(res.scope, 'remote');
    assert.equal(res.tone, 'neutral');
    assert.equal(res.shortLabel, 'Self-hosted server');
    assert.ok(res.caveat && res.caveat.length > 0);
  });

  it('reports warning tone whenever airgap mode is explicitly disabled', () => {
    const res = getTrustSummary({ hostname: 'localhost', airgapMode: false });
    assert.equal(res.tone, 'warning');
    assert.equal(res.shortLabel, 'Air-gap off');
    assert.equal(res.airgapLabel, 'Disabled');
    assert.ok(res.caveat?.includes('AIRGAP_STRICT_MODE=true'));
  });

  it('handles unknown/loading airgapMode without claiming enabled', () => {
    const res = getTrustSummary({ hostname: '192.168.1.20', airgapMode: null });
    assert.equal(res.tone, 'neutral');
    assert.equal(res.shortLabel, 'Local network');
    assert.equal(res.airgapLabel, 'Checking');
  });
});

describe('buildVerificationSummary', () => {
  it('includes live origin, scope, and airgap status', () => {
    const text = buildVerificationSummary({
      version: '2.22.0',
      origin: 'http://localhost:3000',
      hostname: 'localhost',
      airgapMode: true,
    });
    assert.ok(text.includes('Server address: http://localhost:3000'));
    assert.ok(text.includes('Host scope: This computer'));
    assert.ok(text.includes('Air-gap mode: Enabled'));
    assert.ok(text.includes('pdfpack_worker_net internal: true'));
  });
});
