import dns from 'node:dns/promises';
import ipaddr from 'ipaddr.js';

/**
 * SSRF-guarded HTTPS fetcher (SEC-02, R11).
 * - Only preapproved HTTPS URLs
 * - Revalidates resolved IP addresses (rejects private, loopback, link-local, multicast, reserved)
 * - Rejects HTTP redirects
 * - Enforces 1 MiB size limit and 1000ms timeout
 */

const MAX_BYTES = 1024 * 1024; // 1 MiB
const TIMEOUT_MS = 1000;

export function isBlockedIp(ipStr: string): boolean {
  try {
    const addr = ipaddr.parse(ipStr);
    const range = addr.range();
    // Allow only global/unicast public addresses
    return range !== 'unicast';
  } catch {
    return true;
  }
}

export async function safeFetchJson(
  urlStr: string,
  allowedOrigins: string[]
): Promise<{ status: number; data: unknown }> {
  let parsed: URL;
  try {
    parsed = new URL(urlStr);
  } catch {
    throw new Error('INVALID_SOURCE_URL');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('HTTPS_REQUIRED');
  }

  const origin = `${parsed.protocol}//${parsed.host}`;
  if (!allowedOrigins.includes(origin)) {
    throw new Error('UNAPPROVED_SOURCE_ORIGIN');
  }

  // Resolve DNS and validate all returned IPs before connecting
  const hostname = parsed.hostname;
  if (ipaddr.isValid(hostname)) {
    if (isBlockedIp(hostname)) {
      throw new Error('BLOCKED_DESTINATION_IP');
    }
  } else {
    const records = await dns.lookup(hostname, { all: true });
    if (records.length === 0) {
      throw new Error('DNS_RESOLUTION_FAILED');
    }
    for (const rec of records) {
      if (isBlockedIp(rec.address)) {
        throw new Error('BLOCKED_DESTINATION_IP');
      }
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const res = await fetch(urlStr, {
      method: 'GET',
      redirect: 'error', // SEC-02: reject redirects
      signal: controller.signal,
      headers: {
        Accept: 'application/json, application/http-message-signatures-directory+json',
        'User-Agent': 'AAV-Verifier/1.0',
      },
    });

    const contentLength = res.headers.get('content-length');
    if (contentLength && Number(contentLength) > MAX_BYTES) {
      throw new Error('RESPONSE_TOO_LARGE');
    }

    const buf = await res.arrayBuffer();
    if (buf.byteLength > MAX_BYTES) {
      throw new Error('RESPONSE_TOO_LARGE');
    }

    const text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
    const data = JSON.parse(text);
    return { status: res.status, data };
  } finally {
    clearTimeout(timer);
  }
}
