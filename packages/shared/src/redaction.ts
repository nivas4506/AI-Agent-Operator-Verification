/**
 * Redaction and sanitization helpers (SEC-04).
 * Ensures raw targets, IPs, cookies, tokens, signatures, credentials, and bodies
 * are never stored in assessments, logs, traces, or exports.
 */

const FORBIDDEN_HEADER_NAMES = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'x-auth-token',
  'signature',
  'signature-input',
  'signature-agent',
  'content-digest',
]);

/**
 * Sanitize a claim string for safe display/storage as inert text (DEC-01, SEC-04).
 */
export function sanitizeClaim(raw: string | null | undefined): string | null {
  if (!raw) return null;
  // Strip control characters and limit length; treat as inert text
  const cleaned = raw.replace(/[\u0000-\u001F\u007F<>]/g, '').trim();
  if (!cleaned) return null;
  return cleaned.slice(0, 128);
}

/**
 * Redact sensitive headers from any diagnostic map.
 */
export function redactHeaders(
  headers: Array<[string, string]>
): Array<[string, string]> {
  return headers.map(([k, v]) => {
    const lower = k.toLowerCase();
    if (FORBIDDEN_HEADER_NAMES.has(lower) || lower.includes('secret') || lower.includes('token') || lower.includes('key')) {
      return [lower, '[REDACTED]'];
    }
    return [lower, v.slice(0, 128)];
  });
}

/**
 * Compute a deterministic SHA-256 hex digest of canonical JSON for idempotency fingerprinting (API-01).
 */
export async function canonicalFingerprint(value: unknown): Promise<string> {
  const { createHash } = await import('node:crypto');
  const stable = stableStringify(value);
  return createHash('sha256').update(stable).digest('hex');
}

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}
