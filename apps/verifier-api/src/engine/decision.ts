import {
  REASON_CODES,
  sanitizeClaim,
  type AssessmentBinding,
  type AssessmentIdentity,
  type CheckResult,
  type DirectObservationInput,
  type IdentityState,
} from '@aav/shared';
import type { Redis } from 'ioredis';
import { evaluateCapture } from './capture.js';
import { evaluateIpCheck, type IpRangeSource } from './network.js';
import {
  parseSignatureHeader,
  parseSignatureInput,
  verifyHttpSignature,
  type DirectoryKey,
} from './signatures.js';
import type { ActiveProfile } from '../services/registry.js';

export interface DecisionContext {
  profiles: ActiveProfile[];
  ipSources: Map<string, IpRangeSource>;
  keyDirectories: Map<string, { keys: DirectoryKey[] | null; unavailable: boolean }>;
  revokedKeysBySigner: Map<string, Set<string>>;
  intermediaries: Array<{
    representedOperatorId: string;
    signerOperatorId: string;
    routePattern: string;
  }>;
  routeCriticalFields: string[];
  requiresBodyDigest: boolean;
  clockHealthy: boolean;
  now: Date;
  redis?: Redis;
}

export interface DecisionOutput {
  identity: AssessmentIdentity;
  reason: string;
  summary: string;
  checks: CheckResult[];
  binding: AssessmentBinding;
  limitations: string[];
  findingTrigger?: {
    type: 'SIGNER_CONFLICT' | 'EXCLUSIVE_RANGE_CONFLICT';
    profileId: string;
    reason: string;
  };
  profileVersion: string;
}

/**
 * Core deterministic decision engine (PRD pages 3, 11, 12, 15).
 */
export async function evaluateDecision(
  obs: DirectObservationInput,
  ctx: DecisionContext
): Promise<DecisionOutput> {
  const capture = evaluateCapture(obs, ctx.profiles);
  const checks: CheckResult[] = [];
  const limitations: string[] = [];
  const nowSec = Math.floor(ctx.now.getTime() / 1000);

  // Extract raw signature headers if present
  const sigInputHeader = obs.http.headers
    .filter(([k]) => k.toLowerCase() === 'signature-input')
    .map(([, v]) => v)
    .join(', ');
  const sigHeader = obs.http.headers
    .filter(([k]) => k.toLowerCase() === 'signature')
    .map(([, v]) => v)
    .join(', ');

  const parsedInputs = sigInputHeader ? parseSignatureInput(sigInputHeader) : new Map();
  const parsedSigs = sigHeader ? parseSignatureHeader(sigHeader) : new Map();

  // Case 1: No candidates matched
  if (capture.candidates.length === 0) {
    return {
      identity: {
        claim: sanitizeClaim(capture.rawClaim),
        claim_source: capture.rawClaimSource,
        state: 'unknown',
        scope: 'none',
        operator: null,
        product: null,
        instance: null,
      },
      reason: REASON_CODES.NO_AGENT_EVIDENCE,
      summary: 'No eligible agent declaration or proof was presented.',
      checks,
      binding: {
        state: 'absent',
        covered: [],
        missing: ctx.routeCriticalFields,
        replay: 'not_applicable',
      },
      limitations: ['NO_ACTION_PROOF'],
      profileVersion: 'none',
    };
  }

  // Filter out crawler-only excluded profiles if no eligible agent claim/proof exists (Order 1)
  const nonCrawlerCandidates = capture.candidates.filter((c) => !c.profile.is_crawler_excluded);
  if (nonCrawlerCandidates.length === 0) {
    return {
      identity: {
        claim: sanitizeClaim(capture.candidates[0].claim),
        claim_source: capture.candidates[0].claim_source,
        state: 'out_of_scope',
        scope: 'none',
        operator: null,
        product: null,
        instance: null,
      },
      reason: REASON_CODES.OUT_OF_SCOPE_CRAWLER,
      summary: 'Only an excluded autonomous crawler role matched.',
      checks,
      binding: {
        state: 'absent',
        covered: [],
        missing: ctx.routeCriticalFields,
        replay: 'not_applicable',
      },
      limitations: [],
      profileVersion: capture.candidates[0].profile.profile_id,
    };
  }

  // Ambiguous equally-supported candidates with no signature resolving them (CAP-05, T02, T26)
  const hasAnySignature = parsedInputs.size > 0 && parsedSigs.size > 0;
  if (nonCrawlerCandidates.length > 1 && !hasAnySignature) {
    return {
      identity: {
        claim: sanitizeClaim(nonCrawlerCandidates[0].claim),
        claim_source: nonCrawlerCandidates[0].claim_source,
        state: 'claimed',
        scope: 'none',
        operator: null,
        product: null,
        instance: null,
      },
      reason: REASON_CODES.AMBIGUOUS_CLAIM,
      summary: 'Multiple equally supported agent claims without resolving proof.',
      checks,
      binding: {
        state: 'absent',
        covered: [],
        missing: ctx.routeCriticalFields,
        replay: 'not_applicable',
      },
      limitations: ['NO_ACTION_PROOF'],
      profileVersion: 'ambiguous',
    };
  }

  // Primary candidate
  const primary = nonCrawlerCandidates[0];
  const prof = primary.profile;
  const claim = sanitizeClaim(primary.claim);
  const profileVersion = `${prof.profile_id}.${prof.active_revision ?? 0}`;

  // Suspended or retired profile checks (SET-05)
  if (prof.status === 'suspended') {
    return {
      identity: {
        claim,
        claim_source: primary.claim_source,
        state: 'failed',
        scope: 'none',
        operator: null,
        product: null,
        instance: null,
      },
      reason: REASON_CODES.PROFILE_SUSPENDED,
      summary: 'The matched operator profile is currently suspended.',
      checks,
      binding: {
        state: 'absent',
        covered: [],
        missing: ctx.routeCriticalFields,
        replay: 'not_applicable',
      },
      limitations: [],
      profileVersion,
    };
  }

  if (prof.status === 'retired') {
    return {
      identity: {
        claim,
        claim_source: primary.claim_source,
        state: 'claimed',
        scope: 'none',
        operator: null,
        product: null,
        instance: null,
      },
      reason: REASON_CODES.PROFILE_RETIRED,
      summary: 'The matched operator profile has been retired.',
      checks,
      binding: {
        state: 'absent',
        covered: [],
        missing: ctx.routeCriticalFields,
        replay: 'not_applicable',
      },
      limitations: ['NO_ACTION_PROOF'],
      profileVersion,
    };
  }

  // Evaluate Network check if configured
  let netCheck: CheckResult | null = null;
  if (prof.config.ip_source) {
    const ipSrc = ctx.ipSources.get(prof.config.ip_source) ?? null;
    netCheck = evaluateIpCheck({
      checkId: 'net_1',
      role: prof.config.ip_role ?? 'advisory',
      exhaustive: prof.config.ip_exhaustive ?? false,
      clientIp: capture.trustedClientIp,
      ipAmbiguous: capture.ipAmbiguous,
      source: ipSrc,
      now: ctx.now,
    });
    checks.push(netCheck);
  }

  // Evaluate Signature check if present or required
  let sigResult: Awaited<ReturnType<typeof verifyHttpSignature>> | null = null;
  if (hasAnySignature) {
    // Find matching label/signer
    for (const [label, sigInput] of parsedInputs.entries()) {
      const sigBytes = parsedSigs.get(label);
      if (!sigBytes) continue;

      const dirName = prof.config.directory_source ?? 'unknown';
      const dirEntry = ctx.keyDirectories.get(dirName) ?? { keys: null, unavailable: true };
      const signerId = prof.config.signer_ids?.[0] ?? claim ?? 'unknown';
      const revokedSet = ctx.revokedKeysBySigner.get(signerId) ?? new Set<string>();

      sigResult = await verifyHttpSignature({
        checkId: `sig_${label}`,
        obs,
        label,
        sigInput,
        sigBytes,
        signerId,
        directoryKeys: dirEntry.keys,
        directoryUnavailable: dirEntry.unavailable,
        revokedKeyIds: revokedSet,
        allowedAlgorithms: prof.config.allowed_algorithms ?? ['ed25519'],
        requiredProfileComponents: prof.config.required_components ?? ['@authority', 'signature-agent'],
        routeCriticalFields: ctx.routeCriticalFields,
        maxLifetimeSec: prof.config.max_lifetime_sec ?? 300,
        requireSingleUseNonce: prof.config.require_single_use_nonce ?? false,
        clockHealthy: ctx.clockHealthy,
        nowSec,
        redis: ctx.redis,
      });
      checks.push(sigResult.check);
      break;
    }
  } else if (prof.config.signature_required) {
    // Capture loss vs missing required signature (CAP-06)
    if (capture.captureIncomplete) {
      checks.push({
        id: 'sig_1',
        role: 'required',
        method: 'http-message-signatures',
        outcome: 'unavailable',
        scope: 'none',
        reason: REASON_CODES.CAPTURE_INCOMPLETE,
        checked_at: ctx.now.toISOString(),
      });
      return {
        identity: {
          claim,
          claim_source: primary.claim_source,
          state: 'unavailable',
          scope: 'none',
          operator: null,
          product: null,
          instance: null,
        },
        reason: REASON_CODES.CAPTURE_INCOMPLETE,
        summary: 'Required signature input was lost during capture.',
        checks,
        binding: {
          state: 'unavailable',
          covered: [],
          missing: ctx.routeCriticalFields,
          replay: 'unavailable',
        },
        limitations: ['CAPTURE_INCOMPLETE'],
        profileVersion,
      };
    }

    checks.push({
      id: 'sig_1',
      role: 'required',
      method: 'http-message-signatures',
      outcome: 'fail',
      scope: 'none',
      reason: REASON_CODES.SIGNATURE_REQUIRED,
      checked_at: ctx.now.toISOString(),
    });
    return {
      identity: {
        claim,
        claim_source: primary.claim_source,
        state: 'failed',
        scope: 'none',
        operator: null,
        product: null,
        instance: null,
      },
      reason: REASON_CODES.SIGNATURE_REQUIRED,
      summary: 'A required operator signature was missing on an intact capture.',
      checks,
      binding: {
        state: 'absent',
        covered: [],
        missing: ctx.routeCriticalFields,
        replay: 'not_applicable',
      },
      limitations: [],
      profileVersion,
    };
  }

  // Body digest check (BND-02)
  if (ctx.requiresBodyDigest || prof.config.require_body_digest) {
    const digestStatus = obs.body_digest?.status ?? 'unavailable';
    if (digestStatus === 'mismatch') {
      return {
        identity: {
          claim,
          claim_source: primary.claim_source,
          state: 'failed',
          scope: 'none',
          operator: null,
          product: null,
          instance: null,
        },
        reason: REASON_CODES.DIGEST_MISMATCH,
        summary: 'Request body contradicted its signed Content-Digest.',
        checks,
        binding: {
          state: 'failed',
          covered: sigResult?.covered ?? [],
          missing: sigResult?.missing ?? ctx.routeCriticalFields,
          replay: sigResult?.replayState ?? 'not_applicable',
        },
        limitations: [],
        profileVersion,
      };
    }
    if (digestStatus === 'unavailable') {
      return {
        identity: {
          claim,
          claim_source: primary.claim_source,
          state: 'unavailable',
          scope: 'none',
          operator: null,
          product: null,
          instance: null,
        },
        reason: REASON_CODES.DIGEST_CHECK_UNAVAILABLE,
        summary: 'Required body digest verification could not be completed.',
        checks,
        binding: {
          state: 'unavailable',
          covered: sigResult?.covered ?? [],
          missing: sigResult?.missing ?? ctx.routeCriticalFields,
          replay: sigResult?.replayState ?? 'unavailable',
        },
        limitations: [],
        profileVersion,
      };
    }
  }

  // Priority evaluation (PRD Page 3):
  // 2. failed
  if (sigResult && sigResult.check.outcome === 'fail') {
    return {
      identity: {
        claim,
        claim_source: primary.claim_source,
        state: 'failed',
        scope: 'none',
        operator: null,
        product: null,
        instance: null,
      },
      reason: sigResult.check.reason,
      summary: 'Applicable cryptographic signature failed verification.',
      checks,
      binding: {
        state: 'failed',
        covered: sigResult.covered,
        missing: sigResult.missing,
        replay: sigResult.replayState,
      },
      limitations: [],
      profileVersion,
    };
  }

  if (netCheck && netCheck.role === 'required' && netCheck.outcome === 'fail') {
    const isExclusiveMiss = prof.is_exclusive && Boolean(prof.config.ip_exhaustive);
    return {
      identity: {
        claim,
        claim_source: primary.claim_source,
        state: 'failed',
        scope: 'none',
        operator: null,
        product: null,
        instance: null,
      },
      reason: isExclusiveMiss ? REASON_CODES.EXCLUSIVE_RANGE_CONFLICT : REASON_CODES.SOURCE_RANGE_MISS,
      summary: 'Source address missed the required approved operator network range.',
      checks,
      binding: {
        state: 'absent',
        covered: [],
        missing: ctx.routeCriticalFields,
        replay: 'not_applicable',
      },
      limitations: [],
      findingTrigger: isExclusiveMiss
        ? {
            type: 'EXCLUSIVE_RANGE_CONFLICT',
            profileId: prof.profile_id,
            reason: REASON_CODES.EXCLUSIVE_RANGE_CONFLICT,
          }
        : undefined,
      profileVersion,
    };
  }

  // 4. Unresolved key after refresh -> claimed (no network fallback, PRD page 3 & 12)
  if (sigResult && sigResult.keyUnresolved) {
    return {
      identity: {
        claim,
        claim_source: primary.claim_source,
        state: 'claimed',
        scope: 'none',
        operator: null,
        product: null,
        instance: null,
      },
      reason: REASON_CODES.KEY_UNRESOLVED,
      summary: 'Signing key remained unresolved after directory refresh; no network fallback applied.',
      checks,
      binding: {
        state: 'unavailable',
        covered: sigResult.covered,
        missing: sigResult.missing,
        replay: 'not_applicable',
      },
      limitations: ['KEY_UNRESOLVED'],
      profileVersion,
    };
  }

  // 3. unavailable (required check unavailable)
  if (sigResult && sigResult.check.outcome === 'unavailable') {
    return {
      identity: {
        claim,
        claim_source: primary.claim_source,
        state: 'unavailable',
        scope: 'none',
        operator: null,
        product: null,
        instance: null,
      },
      reason: sigResult.check.reason,
      summary: 'A required signature verification dependency was unavailable.',
      checks,
      binding: {
        state: 'unavailable',
        covered: sigResult.covered,
        missing: sigResult.missing,
        replay: 'unavailable',
      },
      limitations: [],
      profileVersion,
    };
  }

  if (netCheck && netCheck.role === 'required' && netCheck.outcome === 'unavailable') {
    return {
      identity: {
        claim,
        claim_source: primary.claim_source,
        state: 'unavailable',
        scope: 'none',
        operator: null,
        product: null,
        instance: null,
      },
      reason: netCheck.reason,
      summary: 'A required network corroboration source was unavailable.',
      checks,
      binding: {
        state: 'absent',
        covered: [],
        missing: ctx.routeCriticalFields,
        replay: 'not_applicable',
      },
      limitations: [],
      profileVersion,
    };
  }

  // 5. verified (accepted signature + all mandatory checks pass)
  if (sigResult && sigResult.check.outcome === 'pass') {
    if (sigResult.missing.includes('@method')) limitations.push('UNSIGNED_METHOD');
    if (sigResult.missing.includes('@target-uri')) limitations.push('UNSIGNED_TARGET');
    if (sigResult.replayState === 'limited') limitations.push('REUSABLE_PROOF');

    return {
      identity: {
        claim,
        claim_source: primary.claim_source,
        state: 'verified',
        scope: 'operator',
        operator: prof.operator_slug,
        product: null,
        instance: null,
      },
      reason: REASON_CODES.OPERATOR_SIGNATURE_VALID,
      summary: 'Operator signature verified against approved key directory.',
      checks,
      binding: {
        state: sigResult.bindingState,
        covered: sigResult.covered,
        missing: sigResult.missing,
        replay: sigResult.replayState,
      },
      limitations,
      profileVersion,
    };
  }

  // 6. corroborated (approved network match + network-only allowed)
  if (netCheck && netCheck.outcome === 'pass' && prof.config.allow_network_only) {
    return {
      identity: {
        claim,
        claim_source: primary.claim_source,
        state: 'corroborated',
        scope: 'operator',
        operator: prof.operator_slug,
        product: null,
        instance: null,
      },
      reason: REASON_CODES.SOURCE_RANGE_MATCH,
      summary: 'The source matches the approved operator network.',
      checks,
      binding: {
        state: 'absent',
        covered: [],
        missing: ctx.routeCriticalFields,
        replay: 'not_applicable',
      },
      limitations: ['NETWORK_ONLY', 'NO_ACTION_PROOF'],
      profileVersion,
    };
  }

  // 7. claimed (name only or advisory miss)
  return {
    identity: {
      claim,
      claim_source: primary.claim_source,
      state: 'claimed',
      scope: 'none',
      operator: null,
      product: null,
      instance: null,
    },
    reason: REASON_CODES.NAME_ONLY,
    summary: 'An agent name was declared without verifying proof.',
    checks,
    binding: {
      state: 'absent',
      covered: [],
      missing: ctx.routeCriticalFields,
      replay: 'not_applicable',
    },
    limitations: ['NO_ACTION_PROOF'],
    profileVersion,
  };
}
