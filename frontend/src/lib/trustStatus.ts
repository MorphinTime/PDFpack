export type HostScope = 'loopback' | 'lan' | 'remote';

export type TrustTone = 'success' | 'neutral' | 'warning';

export interface TrustSummary {
  scope: HostScope;
  scopeLabel: string;
  tone: TrustTone;
  shortLabel: string;
  airgapLabel: string;
  heading: string;
  description: string;
  caveat: string | null;
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

function parseIpv4Octets(hostname: string): [number, number, number, number] | null {
  const parts = hostname.split('.');
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const num = Number(part);
    if (!Number.isInteger(num) || num < 0 || num > 255) return null;
    octets.push(num);
  }
  return [octets[0], octets[1], octets[2], octets[3]];
}

export function classifyHostOrigin(hostname: string): HostScope {
  const normalized = (hostname || '').trim().toLowerCase().replace(/\.$/, '');
  if (!normalized) return 'remote';
  if (LOOPBACK_HOSTS.has(normalized)) return 'loopback';

  const octets = parseIpv4Octets(normalized);
  if (octets) {
    const [a, b] = octets;
    if (a === 127) return 'loopback';
    if (a === 10) return 'lan';
    if (a === 172 && b >= 16 && b <= 31) return 'lan';
    if (a === 192 && b === 168) return 'lan';
    if (a === 169 && b === 254) return 'lan';
    return 'remote';
  }

  if (normalized.endsWith('.local') || normalized.endsWith('.lan') || normalized.endsWith('.internal')) {
    return 'lan';
  }

  // Bracketed IPv6 private ranges (fc00::/7, fe80::/10)
  const ipv6 = normalized.replace(/^\[|\]$/g, '');
  if (ipv6.includes(':')) {
    if (ipv6 === '::1') return 'loopback';
    if (/^(fc|fd|fe8|fe9|fea|feb)/i.test(ipv6)) return 'lan';
  }

  return 'remote';
}

export function getScopeLabel(scope: HostScope): string {
  switch (scope) {
    case 'loopback':
      return 'This computer';
    case 'lan':
      return 'Local network';
    case 'remote':
    default:
      return 'Self-hosted server';
  }
}

export function getTrustSummary(params: {
  hostname?: string | null;
  airgapMode?: boolean | null;
}): TrustSummary {
  const scope = classifyHostOrigin(params.hostname ?? '');
  const scopeLabel = getScopeLabel(scope);
  const airgapMode = params.airgapMode;

  if (airgapMode === false) {
    return {
      scope,
      scopeLabel,
      tone: 'warning',
      shortLabel: 'Air-gap off',
      airgapLabel: 'Disabled',
      heading: 'Stored on this PDFpack server',
      description:
        'Files are stored and processed on this PDFpack server. Air-gap mode is currently turned off in server settings.',
      caveat:
        'Ask your admin to enable AIRGAP_STRICT_MODE=true if outbound network blocking is required.',
    };
  }

  const airgapLabel = airgapMode === true ? 'Enabled' : 'Checking';

  if (scope === 'loopback') {
    return {
      scope,
      scopeLabel,
      tone: airgapMode === true ? 'success' : 'neutral',
      shortLabel: airgapMode === true ? 'Air-gapped · This computer' : 'This computer',
      airgapLabel,
      heading: 'Stays on this computer',
      description:
        'PDFpack is running on this computer. Files are stored in your local vault and processed by the local worker, not sent to an external cloud.',
      caveat: null,
    };
  }

  if (scope === 'lan') {
    return {
      scope,
      scopeLabel,
      tone: airgapMode === true ? 'success' : 'neutral',
      shortLabel: airgapMode === true ? 'Air-gapped · Local network' : 'Local network',
      airgapLabel,
      heading: 'Stays on your local network',
      description:
        'Files are stored and processed on this PDFpack server inside your private network. Nothing is sent to an external cloud.',
      caveat: null,
    };
  }

  return {
    scope,
    scopeLabel,
    tone: 'neutral',
    shortLabel: 'Self-hosted server',
    airgapLabel,
    heading: 'Stored on this PDFpack server',
    description:
      'Files are uploaded to and processed on the server hosting this PDFpack address. No external cloud services are used by the app.',
    caveat:
      'This address is outside a local IP range. If it runs behind a reverse proxy or tunnel, network exposure depends on your admin setup.',
  };
}

export function buildVerificationSummary(params: {
  version: string;
  origin: string;
  hostname: string;
  airgapMode: boolean | null;
}): string {
  const summary = getTrustSummary({
    hostname: params.hostname,
    airgapMode: params.airgapMode,
  });

  return [
    'PDFpack Data & Privacy Verification',
    `Version: ${params.version}`,
    `Server address: ${params.origin}`,
    `Host scope: ${summary.scopeLabel}`,
    `Air-gap mode: ${summary.airgapLabel}`,
    'Browser policy: Same-origin only (CSP default-src \'self\'; connect-src \'self\' blob:)',
    'External assets: None (fonts and sounds bundled locally)',
    'Worker network: Isolated (pdfpack_worker_net internal: true in docker-compose.yml)',
    'Integrity: SHA-256 vault checksum verification',
  ].join('\n');
}
