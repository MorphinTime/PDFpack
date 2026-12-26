/**
 * Universal Web Crypto Token Utility for PDFpack.
 * Compatible with Next.js Edge Runtime, Node.js, and browser environments.
 * Verifies standard HS256 JWT tokens created by the FastAPI backend or gatekeeper.
 */

function fromBase64Url(base64url: string): Uint8Array {
  let base64 = base64url.replace(/-/g, '+').replace(/_/g, '/');
  while (base64.length % 4) {
    base64 += '=';
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function getCryptoKey(secret: string): Promise<CryptoKey> {
  const enc = new TextEncoder();
  return await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

export interface SessionPayload {
  sub: string;
  role: string;
  email?: string;
  org?: string;
  iat?: number;
  exp?: number;
  [key: string]: unknown;
}

/**
 * Validates the HS256 cryptographic signature and expiry of a session JWT.
 * Accepts an optional previousSecret so secret rotations stay seamless across edge and API.
 */
export async function verifySessionToken(
  token: string | undefined | null,
  secret: string,
  previousSecret?: string | null
): Promise<SessionPayload | null> {
  if (!token) return null;

  try {
    const parts = token.trim().split('.');
    if (parts.length !== 3) return null;

    const [headerB64, payloadB64, signatureB64] = parts;
    const enc = new TextEncoder();
    const dataToSign = `${headerB64}.${payloadB64}`;

    const candidateSecrets = [secret];
    if (previousSecret && previousSecret.length >= 32) {
      candidateSecrets.push(previousSecret);
    }

    const signatureBytes = fromBase64Url(signatureB64);
    let isValid = false;
    for (const candidate of candidateSecrets) {
      const key = await getCryptoKey(candidate);
      const ok = await crypto.subtle.verify(
        'HMAC',
        key,
        signatureBytes as unknown as BufferSource,
        enc.encode(dataToSign)
      );
      if (ok) {
        isValid = true;
        break;
      }
    }

    if (!isValid) return null;

    const headerJson = new TextDecoder().decode(fromBase64Url(headerB64));
    const header = JSON.parse(headerJson) as { alg?: string; typ?: string };
    if (header.alg !== 'HS256') {
      return null;
    }

    const payloadJson = new TextDecoder().decode(fromBase64Url(payloadB64));
    const payload = JSON.parse(payloadJson) as SessionPayload;

    const now = Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== 'number' || typeof payload.iat !== 'number') {
      return null;
    }
    if (payload.exp < now || payload.iat > now + 60) {
      return null;
    }
    if (payload.iss !== 'pdfpack-api' || payload.aud !== 'pdfpack-api') {
      return null;
    }

    return payload;
  } catch {
    return null;
  }
}
