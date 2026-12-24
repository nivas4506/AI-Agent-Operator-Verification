import dns from 'node:dns/promises';
import ipaddr from 'ipaddr.js';
import { REASON_CODES, type CheckResult, type CheckRole } from '@aav/shared';

export interface IpRangeSource {
  source_name: string;
  revision: string;
  refreshed_at: string;
  expires_at: string;
  status: string;
  prefixes: string[]; // CIDR strings e.g. "192.0.2.0/28"
}

/**
 * Check if clientIp falls within any CIDR in prefixes (NET-02).
 * Handles both IPv4 and IPv6, normalizing IPv4-mapped IPv6 addresses.
 */
export function ipMatchesPrefixes(clientIp: string, prefixes: string[]): boolean {
  let addr: ipaddr.IPv4 | ipaddr.IPv6;
  try {
    addr = ipaddr.parse(clientIp);
    if (addr.kind() === 'ipv6' && (addr as ipaddr.IPv6).isIPv4MappedAddress()) {
      addr = (addr as ipaddr.IPv6).toIPv4Address();
    }
  } catch {
    return false;
  }

  for (const cidr of prefixes) {
    try {
      const [net, prefixLen] = ipaddr.parseCIDR(cidr);
      if (addr.kind() === net.kind()) {
        if (addr.match(net, prefixLen)) {
          return true;
        }
      }
    } catch {
      // Skip malformed CIDR in list
    }
  }
  return false;
}

/**
 * Evaluate IP range corroboration (NET-01, NET-02, NET-05, NET-06).
 */
export function evaluateIpCheck(params: {
  checkId: string;
  role: CheckRole;
  exhaustive: boolean;
  clientIp: string | null;
  ipAmbiguous: boolean;
  source: IpRangeSource | null;
  now: Date;
}): CheckResult {
  const checkedAt = params.now.toISOString();
  const base: Omit<CheckResult, 'outcome' | 'reason'> = {
    id: params.checkId,
    role: params.role,
    method: 'ip-ranges',
    scope: 'operator',
    source: params.source?.source_name ?? 'unknown',
    revision: params.source?.revision ?? '0',
    checked_at: checkedAt,
    refreshed_at: params.source?.refreshed_at,
  };

  if (params.ipAmbiguous || !params.clientIp) {
    return {
      ...base,
      outcome: 'unavailable',
      reason: REASON_CODES.NETWORK_SOURCE_UNAVAILABLE,
      details: { cause: params.ipAmbiguous ? 'ambiguous_proxy' : 'missing_client_ip' },
    };
  }

  if (!params.source || params.source.status === 'quarantined' || params.source.status === 'pending') {
    return {
      ...base,
      outcome: 'unavailable',
      reason: REASON_CODES.NETWORK_SOURCE_UNAVAILABLE,
      details: { cause: 'source_missing_or_quarantined' },
    };
  }

  const expiresAt = new Date(params.source.expires_at);
  if (Number.isNaN(expiresAt.getTime()) || params.now.getTime() >= expiresAt.getTime()) {
    return {
      ...base,
      outcome: 'unavailable',
      reason: REASON_CODES.NETWORK_SOURCE_UNAVAILABLE,
      details: { cause: 'source_expired', expired_at: params.source.expires_at },
    };
  }

  const matched = ipMatchesPrefixes(params.clientIp, params.source.prefixes);
  if (matched) {
    return {
      ...base,
      outcome: 'pass',
      reason: REASON_CODES.SOURCE_RANGE_MATCH,
    };
  }

  return {
    ...base,
    outcome: 'fail',
    reason: REASON_CODES.SOURCE_RANGE_MISS,
    details: { exhaustive: params.exhaustive },
  };
}

/**
 * Evaluate reverse + forward DNS corroboration at a label boundary (NET-03).
 */
export async function evaluateDnsCheck(params: {
  checkId: string;
  role: CheckRole;
  clientIp: string | null;
  approvedSuffixes: string[];
  now: Date;
  timeoutMs?: number;
  resolver?: {
    reverse: (ip: string) => Promise<string[]>;
    lookup: (hostname: string) => Promise<string[]>;
  };
}): Promise<CheckResult> {
  const checkedAt = params.now.toISOString();
  const base: Omit<CheckResult, 'outcome' | 'reason'> = {
    id: params.checkId,
    role: params.role,
    method: 'dns-reverse-forward',
    scope: 'operator',
    checked_at: checkedAt,
  };

  if (!params.clientIp) {
    return {
      ...base,
      outcome: 'unavailable',
      reason: REASON_CODES.DNS_UNAVAILABLE,
    };
  }

  const reverseFn = params.resolver?.reverse ?? ((ip: string) => dns.reverse(ip));
  const lookupFn =
    params.resolver?.lookup ??
    (async (host: string) => {
      const recs = await dns.lookup(host, { all: true });
      return recs.map((r) => r.address);
    });

  const timeoutMs = params.timeoutMs ?? 1000;

  try {
    const ptrHosts = await withTimeout(reverseFn(params.clientIp), timeoutMs);
    if (ptrHosts.length === 0) {
      return { ...base, outcome: 'fail', reason: REASON_CODES.DNS_MISMATCH };
    }

    for (const rawHost of ptrHosts) {
      const host = rawHost.toLowerCase().replace(/\.$/, '');
      const suffixMatch = params.approvedSuffixes.some((suf) => {
        const cleanSuf = suf.toLowerCase().replace(/^\./, '');
        // Label-boundary check: exact match or ".suffix"
        return host === cleanSuf || host.endsWith(`.${cleanSuf}`);
      });

      if (!suffixMatch) continue;

      const forwardIps = await withTimeout(lookupFn(host), timeoutMs);
      if (forwardIps.includes(params.clientIp)) {
        return {
          ...base,
          outcome: 'pass',
          reason: REASON_CODES.DNS_MATCH,
        };
      }
    }

    return { ...base, outcome: 'fail', reason: REASON_CODES.DNS_MISMATCH };
  } catch {
    return {
      ...base,
      outcome: 'unavailable',
      reason: REASON_CODES.DNS_UNAVAILABLE,
    };
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('DNS_TIMEOUT')), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      }
    );
  });
}
