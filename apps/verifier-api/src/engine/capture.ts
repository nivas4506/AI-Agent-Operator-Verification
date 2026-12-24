import ipaddr from 'ipaddr.js';
import type { DirectObservationInput } from '@aav/shared';
import type { ActiveProfile } from '../services/registry.js';

export interface CandidateMatch {
  profile: ActiveProfile;
  claim: string;
  claim_source: string;
  match_quality: 'signer' | 'exact_token';
}

export interface CaptureEvaluation {
  trustedClientIp: string | null;
  ipAmbiguous: boolean;
  ipMalformed: boolean;
  captureIncomplete: boolean;
  lostFields: string[];
  candidates: CandidateMatch[];
  rawClaim: string | null;
  rawClaimSource: string | null;
}

/**
 * Parse structured dictionary or bare quoted values from Signature-Agent header.
 * Supports:
 *   Signature-Agent: "https://chatgpt.com"
 *   Signature-Agent: g="https://agent.bot.goog"
 *   Signature-Agent: sig1="https://agent-demo.example/.well-known/http-message-signatures-directory"
 */
export function parseSignatureAgentHeader(value: string): Array<{ label: string | null; signer: string }> {
  const results: Array<{ label: string | null; signer: string }> = [];
  const parts = value.split(',').map((p) => p.trim()).filter(Boolean);
  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx > 0 && !part.startsWith('"')) {
      const label = part.slice(0, eqIdx).trim();
      const rawVal = part.slice(eqIdx + 1).trim();
      const unquoted = rawVal.replace(/^"|"$/g, '');
      results.push({ label, signer: unquoted });
    } else {
      const unquoted = part.replace(/^"|"$/g, '');
      results.push({ label: null, signer: unquoted });
    }
  }
  return results;
}

/**
 * Check if User-Agent contains an exact product token (e.g. "ExampleFetch/1.0" matches "ExampleFetch",
 * whereas "MyCustomExampleFetchBot" embedded substring does NOT match, per CAP-04 / T02).
 */
export function matchesExactProductToken(ua: string, productToken: string): boolean {
  // HTTP product tokens are separated by whitespace, '/' or '('
  const regex = new RegExp(`(?:^|\\s)${escapeRegex(productToken)}(?:/[\\w.-]+)?(?:$|\\s|\\()`);
  return regex.test(ua);
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function evaluateCapture(
  obs: DirectObservationInput,
  profiles: ActiveProfile[]
): CaptureEvaluation {
  // 1. Evaluate source IP trust (CAP-03)
  let trustedClientIp: string | null = null;
  let ipAmbiguous = false;
  let ipMalformed = false;

  if (obs.source.origin === 'ambiguous_proxy') {
    ipAmbiguous = true;
  } else if (obs.source.ip) {
    if (ipaddr.isValid(obs.source.ip)) {
      trustedClientIp = obs.source.ip;
    } else {
      ipMalformed = true;
    }
  }

  // 2. Capture completeness (CAP-06)
  const captureIncomplete = obs.capture.status === 'incomplete';
  const lostFields = obs.capture.lost_fields ?? [];

  // 3. Extract headers (case-insensitive lookup while preserving ordered pairs)
  const uaValues = obs.http.headers
    .filter(([k]) => k.toLowerCase() === 'user-agent')
    .map(([, v]) => v);
  const sigAgentValues = obs.http.headers
    .filter(([k]) => k.toLowerCase() === 'signature-agent')
    .map(([, v]) => v);

  const parsedSigners = sigAgentValues.flatMap(parseSignatureAgentHeader);

  // 4. Match candidate profiles independently (CAP-04, CAP-05)
  const candidates: CandidateMatch[] = [];
  let rawClaim: string | null = null;
  let rawClaimSource: string | null = null;

  for (const profile of profiles) {
    let matched = false;

    // Check Signature-Agent signer IDs first (works even without User-Agent, CAP-04)
    if (profile.config.signer_ids && parsedSigners.length > 0) {
      for (const ps of parsedSigners) {
        if (
          profile.config.signer_ids.includes(ps.signer) ||
          profile.config.signer_ids.includes(`"${ps.signer}"`)
        ) {
          candidates.push({
            profile,
            claim: ps.signer,
            claim_source: 'signature-agent',
            match_quality: 'signer',
          });
          matched = true;
          if (!rawClaim) {
            rawClaim = ps.signer;
            rawClaimSource = 'signature-agent';
          }
          break;
        }
      }
    }

    if (matched) continue;

    // Check token rules (e.g., User-Agent product token)
    if (profile.config.token_rules) {
      for (const rule of profile.config.token_rules) {
        if (rule.header.toLowerCase() === 'user-agent') {
          for (const ua of uaValues) {
            if (rule.match_type === 'exact_product' && matchesExactProductToken(ua, rule.pattern)) {
              candidates.push({
                profile,
                claim: rule.pattern,
                claim_source: 'user-agent',
                match_quality: 'exact_token',
              });
              matched = true;
              if (!rawClaim) {
                rawClaim = rule.pattern;
                rawClaimSource = 'user-agent';
              }
              break;
            }
          }
        }
        if (matched) break;
      }
    }
  }

  return {
    trustedClientIp,
    ipAmbiguous,
    ipMalformed,
    captureIncomplete,
    lostFields,
    candidates,
    rawClaim,
    rawClaimSource,
  };
}
