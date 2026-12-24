import { createPublicKey, verify as cryptoVerify } from 'node:crypto';
import type { Redis } from 'ioredis';
import {
  REASON_CODES,
  type BindingState,
  type CheckResult,
  type ReplayState,
} from '@aav/shared';
import type { DirectObservationInput } from '@aav/shared';

export interface ParsedSignatureInput {
  label: string;
  components: string[];
  rawParams: string;
  created?: number;
  expires?: number;
  keyid?: string;
  nonce?: string;
  alg?: string;
  tag?: string;
}

export interface DirectoryKey {
  kid: string;
  kty: string;
  crv?: string;
  x?: string;
  use?: string;
  nbf?: number;
  exp?: number;
}

export interface SignatureVerifyResult {
  check: CheckResult;
  bindingState: BindingState;
  replayState: ReplayState;
  covered: string[];
  missing: string[];
  keyUnresolved?: boolean;
  keySourceUnavailable?: boolean;
  unsupportedFormat?: boolean;
}

/**
 * Parse RFC 9421 Signature-Input dictionary members.
 * Example: sig1=("@method" "@authority" "@target-uri" "signature-agent");created=1700000000;expires=1700000300;keyid="k1";nonce="n1";tag="web-bot-auth"
 */
export function parseSignatureInput(headerVal: string): Map<string, ParsedSignatureInput> {
  const map = new Map<string, ParsedSignatureInput>();
  // Split top-level dictionary members safely outside quotes/parens
  const members = splitTopLevelCommas(headerVal);
  for (const member of members) {
    const eqIdx = member.indexOf('=');
    if (eqIdx <= 0) continue;
    const label = member.slice(0, eqIdx).trim();
    const rest = member.slice(eqIdx + 1).trim();
    if (!rest.startsWith('(')) continue;
    const closeParen = rest.indexOf(')');
    if (closeParen < 0) continue;

    const compInner = rest.slice(1, closeParen);
    const components: string[] = [];
    const compMatches = compInner.matchAll(/"([^"]+)"/g);
    for (const m of compMatches) {
      components.push(m[1]);
    }

    const paramsStr = rest.slice(closeParen + 1);
    const parsed: ParsedSignatureInput = {
      label,
      components,
      rawParams: rest,
    };

    for (const part of paramsStr.split(';')) {
      const p = part.trim();
      if (!p) continue;
      const pEq = p.indexOf('=');
      if (pEq <= 0) continue;
      const k = p.slice(0, pEq).trim();
      const v = p.slice(pEq + 1).trim().replace(/^"|"$/g, '');
      if (k === 'created') parsed.created = Number(v);
      else if (k === 'expires') parsed.expires = Number(v);
      else if (k === 'keyid') parsed.keyid = v;
      else if (k === 'nonce') parsed.nonce = v;
      else if (k === 'alg') parsed.alg = v;
      else if (k === 'tag') parsed.tag = v;
    }

    map.set(label, parsed);
  }
  return map;
}

/**
 * Parse RFC 9421 Signature dictionary: label=:base64:
 */
export function parseSignatureHeader(headerVal: string): Map<string, Buffer> {
  const map = new Map<string, Buffer>();
  const members = splitTopLevelCommas(headerVal);
  for (const member of members) {
    const eqIdx = member.indexOf('=');
    if (eqIdx <= 0) continue;
    const label = member.slice(0, eqIdx).trim();
    const val = member.slice(eqIdx + 1).trim();
    if (val.startsWith(':') && val.endsWith(':')) {
      const b64 = val.slice(1, -1);
      map.set(label, Buffer.from(b64, 'base64'));
    }
  }
  return map;
}

function splitTopLevelCommas(input: string): string[] {
  const out: string[] = [];
  let current = '';
  let inQuotes = false;
  let inParens = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === '"' && input[i - 1] !== '\\') inQuotes = !inQuotes;
    else if (!inQuotes && ch === '(') inParens = true;
    else if (!inQuotes && ch === ')') inParens = false;

    if (ch === ',' && !inQuotes && !inParens) {
      if (current.trim()) out.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

/**
 * Build RFC 9421 signature base string from exact captured HTTP components (SIG-03).
 */
export function buildSignatureBase(
  obs: DirectObservationInput,
  sigInput: ParsedSignatureInput
): string | null {
  const lines: string[] = [];
  for (const comp of sigInput.components) {
    const lower = comp.toLowerCase();
    let val: string | null = null;
    if (lower === '@method') {
      val = obs.http.method.toUpperCase();
    } else if (lower === '@scheme') {
      val = obs.http.scheme.toLowerCase();
    } else if (lower === '@authority') {
      val = obs.http.authority;
    } else if (lower === '@target-uri') {
      val = `${obs.http.scheme}://${obs.http.authority}${obs.http.target}`;
    } else if (lower === '@request-target') {
      val = obs.http.target;
    } else if (lower === '@path') {
      const qIdx = obs.http.target.indexOf('?');
      val = qIdx >= 0 ? obs.http.target.slice(0, qIdx) : obs.http.target;
    } else if (lower === '@query') {
      const qIdx = obs.http.target.indexOf('?');
      val = qIdx >= 0 ? obs.http.target.slice(qIdx) : '?';
    } else {
      // Ordered header lookup; join multiple instances with ", " per RFC 9421
      const matches = obs.http.headers
        .filter(([k]) => k.toLowerCase() === lower)
        .map(([, v]) => v.trim());
      if (matches.length > 0) {
        val = matches.join(', ');
      }
    }
    if (val === null) return null;
    lines.push(`"${lower}": ${val}`);
  }
  lines.push(`"@signature-params": ${sigInput.rawParams}`);
  return lines.join('\n');
}

/**
 * Verify an RFC 9421 + Web Bot Auth signature and compute action binding + replay state.
 */
export async function verifyHttpSignature(params: {
  checkId: string;
  obs: DirectObservationInput;
  label: string;
  sigInput: ParsedSignatureInput;
  sigBytes: Buffer;
  signerId: string;
  directoryKeys: DirectoryKey[] | null;
  directoryUnavailable: boolean;
  revokedKeyIds: Set<string>;
  allowedAlgorithms: string[];
  requiredProfileComponents: string[];
  routeCriticalFields: string[];
  maxLifetimeSec: number;
  requireSingleUseNonce: boolean;
  clockHealthy: boolean;
  nowSec: number;
  redis?: Redis;
}): Promise<SignatureVerifyResult> {
  const checkedAt = new Date(params.nowSec * 1000).toISOString();
  const baseCheck: Omit<CheckResult, 'outcome' | 'reason'> = {
    id: params.checkId,
    role: 'required',
    method: 'http-message-signatures',
    scope: 'operator',
    checked_at: checkedAt,
    label: params.label,
    signer: params.signerId,
    covered: params.sigInput.components,
    missing: params.routeCriticalFields.filter(
      (f) => !params.sigInput.components.includes(f)
    ),
  };

  // 1. Clock health (SIG-04)
  if (!params.clockHealthy) {
    return {
      check: { ...baseCheck, outcome: 'unavailable', reason: REASON_CODES.CLOCK_UNHEALTHY },
      bindingState: 'unavailable',
      replayState: 'unavailable',
      covered: params.sigInput.components,
      missing: baseCheck.missing ?? [],
    };
  }

  // 2. Algorithm allowlist (SIG-03)
  const alg = (params.sigInput.alg ?? 'ed25519').toLowerCase();
  if (!params.allowedAlgorithms.includes(alg)) {
    return {
      check: { ...baseCheck, outcome: 'fail', reason: REASON_CODES.ALGORITHM_PROHIBITED },
      bindingState: 'failed',
      replayState: params.requireSingleUseNonce ? 'enforced' : 'limited',
      covered: params.sigInput.components,
      missing: baseCheck.missing ?? [],
    };
  }

  // 3. Time & lifetime checks (SIG-04)
  const { created, expires } = params.sigInput;
  if (created === undefined || expires === undefined || expires <= created) {
    return {
      check: { ...baseCheck, outcome: 'fail', reason: REASON_CODES.SIGNATURE_INTERVAL_INVALID },
      bindingState: 'failed',
      replayState: params.requireSingleUseNonce ? 'enforced' : 'limited',
      covered: params.sigInput.components,
      missing: baseCheck.missing ?? [],
    };
  }
  if (created > params.nowSec) {
    return {
      check: { ...baseCheck, outcome: 'fail', reason: REASON_CODES.SIGNATURE_FUTURE_CREATED },
      bindingState: 'failed',
      replayState: params.requireSingleUseNonce ? 'enforced' : 'limited',
      covered: params.sigInput.components,
      missing: baseCheck.missing ?? [],
    };
  }
  if (params.nowSec >= expires || expires - created > params.maxLifetimeSec) {
    return {
      check: { ...baseCheck, outcome: 'fail', reason: REASON_CODES.SIGNATURE_EXPIRED },
      bindingState: 'failed',
      replayState: params.requireSingleUseNonce ? 'enforced' : 'limited',
      covered: params.sigInput.components,
      missing: baseCheck.missing ?? [],
    };
  }

  // 4. Required profile components (SIG-03)
  for (const reqComp of params.requiredProfileComponents) {
    if (!params.sigInput.components.includes(reqComp)) {
      return {
        check: { ...baseCheck, outcome: 'fail', reason: REASON_CODES.MISSING_REQUIRED_COMPONENT },
        bindingState: 'failed',
        replayState: params.requireSingleUseNonce ? 'enforced' : 'limited',
        covered: params.sigInput.components,
        missing: baseCheck.missing ?? [],
      };
    }
  }

  // 5. Key lookup & revocation (SIG-02, SIG-05, SIG-06)
  const keyid = params.sigInput.keyid;
  if (!keyid) {
    return {
      check: { ...baseCheck, outcome: 'fail', reason: REASON_CODES.SIGNATURE_INVALID },
      bindingState: 'failed',
      replayState: 'not_applicable',
      covered: params.sigInput.components,
      missing: baseCheck.missing ?? [],
    };
  }

  if (params.revokedKeyIds.has(keyid)) {
    return {
      check: { ...baseCheck, outcome: 'fail', reason: REASON_CODES.KEY_REVOKED },
      bindingState: 'failed',
      replayState: params.requireSingleUseNonce ? 'enforced' : 'limited',
      covered: params.sigInput.components,
      missing: baseCheck.missing ?? [],
    };
  }

  if (params.directoryUnavailable || !params.directoryKeys) {
    return {
      check: { ...baseCheck, outcome: 'unavailable', reason: REASON_CODES.KEY_SOURCE_UNAVAILABLE },
      bindingState: 'unavailable',
      replayState: 'unavailable',
      covered: params.sigInput.components,
      missing: baseCheck.missing ?? [],
      keySourceUnavailable: true,
    };
  }

  const key = params.directoryKeys.find((k) => k.kid === keyid);
  if (!key) {
    return {
      check: { ...baseCheck, outcome: 'unavailable', reason: REASON_CODES.KEY_UNRESOLVED },
      bindingState: 'unavailable',
      replayState: 'not_applicable',
      covered: params.sigInput.components,
      missing: baseCheck.missing ?? [],
      keyUnresolved: true,
    };
  }

  if (key.kty !== 'OKP' || key.crv !== 'Ed25519' || !key.x) {
    return {
      check: { ...baseCheck, outcome: 'fail', reason: REASON_CODES.ALGORITHM_PROHIBITED },
      bindingState: 'failed',
      replayState: 'not_applicable',
      covered: params.sigInput.components,
      missing: baseCheck.missing ?? [],
    };
  }

  // 6. Cryptographic verification over exact signature base
  const sigBase = buildSignatureBase(params.obs, params.sigInput);
  if (!sigBase) {
    return {
      check: { ...baseCheck, outcome: 'fail', reason: REASON_CODES.SIGNATURE_INVALID },
      bindingState: 'failed',
      replayState: 'not_applicable',
      covered: params.sigInput.components,
      missing: baseCheck.missing ?? [],
    };
  }

  let validSig = false;
  try {
    const pubKey = createPublicKey({
      key: { kty: 'OKP', crv: 'Ed25519', x: key.x },
      format: 'jwk',
    });
    validSig = cryptoVerify(null, Buffer.from(sigBase, 'utf8'), pubKey, params.sigBytes);
  } catch {
    validSig = false;
  }

  if (!validSig) {
    // Invalid signature consumes NO nonce (BND-04)
    return {
      check: { ...baseCheck, outcome: 'fail', reason: REASON_CODES.SIGNATURE_INVALID },
      bindingState: 'failed',
      replayState: params.requireSingleUseNonce ? 'enforced' : 'limited',
      covered: params.sigInput.components,
      missing: baseCheck.missing ?? [],
    };
  }

  // 7. Single-use nonce reservation (BND-04)
  let replayState: ReplayState = 'limited';
  if (params.requireSingleUseNonce) {
    if (!params.sigInput.nonce) {
      return {
        check: { ...baseCheck, outcome: 'fail', reason: REASON_CODES.MISSING_REQUIRED_COMPONENT },
        bindingState: 'failed',
        replayState: 'enforced',
        covered: params.sigInput.components,
        missing: baseCheck.missing ?? [],
      };
    }
    if (!params.redis) {
      return {
        check: { ...baseCheck, outcome: 'unavailable', reason: REASON_CODES.REPLAY_STORE_UNAVAILABLE },
        bindingState: 'unavailable',
        replayState: 'unavailable',
        covered: params.sigInput.components,
        missing: baseCheck.missing ?? [],
      };
    }
    const nonceKey = `nonce:${params.signerId}:${keyid}:${params.obs.http.authority}:${params.sigInput.nonce}`;
    const ttl = Math.max(60, expires - params.nowSec + 10);
    try {
      const setRes = await params.redis.set(nonceKey, '1', 'EX', ttl, 'NX');
      if (setRes !== 'OK') {
        return {
          check: { ...baseCheck, outcome: 'fail', reason: REASON_CODES.PROOF_REPLAY },
          bindingState: 'failed',
          replayState: 'enforced',
          covered: params.sigInput.components,
          missing: baseCheck.missing ?? [],
        };
      }
      replayState = 'enforced';
    } catch {
      return {
        check: { ...baseCheck, outcome: 'unavailable', reason: REASON_CODES.REPLAY_STORE_UNAVAILABLE },
        bindingState: 'unavailable',
        replayState: 'unavailable',
        covered: params.sigInput.components,
        missing: baseCheck.missing ?? [],
      };
    }
  }

  // 8. Action binding completeness (BND-01..BND-03)
  const missing = baseCheck.missing ?? [];
  const bindingState: BindingState = missing.length === 0 ? 'complete' : 'limited';

  return {
    check: {
      ...baseCheck,
      outcome: 'pass',
      reason: REASON_CODES.OPERATOR_SIGNATURE_VALID,
    },
    bindingState,
    replayState,
    covered: params.sigInput.components,
    missing,
  };
}
