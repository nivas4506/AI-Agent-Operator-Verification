/**
 * Core PRD contracts, enums, reason codes, and types for AI Agent Operator Verification.
 * Grounded in AI_Agent_Operator_Verification_PRD.md (pages 2–17).
 */

export type IdentityState =
  | 'out_of_scope'
  | 'failed'
  | 'unavailable'
  | 'verified'
  | 'corroborated'
  | 'claimed'
  | 'unknown';

export type IdentityScope = 'operator' | 'product' | 'instance' | 'none';

export type BindingState = 'complete' | 'limited' | 'absent' | 'failed' | 'unavailable';

export type ReplayState = 'enforced' | 'limited' | 'unavailable' | 'not_applicable';

export type CheckOutcome = 'pass' | 'fail' | 'unavailable' | 'skipped' | 'unsupported';

export type CheckRole = 'required' | 'advisory';

export type ProfileStatus = 'draft' | 'pending' | 'published' | 'suspended' | 'retired';

export type FindingStatus = 'open' | 'investigating' | 'resolved' | 'dismissed';

export type SubmissionMode = 'direct_api' | 'ingress_ref';

export type CaptureStatus = 'intact' | 'incomplete';

export type Role =
  | 'submit'
  | 'read'
  | 'investigate'
  | 'export'
  | 'propose'
  | 'approve'
  | 'admin';

/**
 * Priority order for identity states (PRD page 3):
 * 1. out_of_scope
 * 2. failed
 * 3. unavailable
 * 4. claimed/unknown (unresolved key, unsupported format, or tie — handled in decision engine)
 * 5. verified
 * 6. corroborated
 * 7. claimed
 * 8. unknown
 */
export const IDENTITY_STATE_PRIORITY: Record<IdentityState, number> = {
  out_of_scope: 1,
  failed: 2,
  unavailable: 3,
  verified: 5,
  corroborated: 6,
  claimed: 7,
  unknown: 8,
};

export const REASON_CODES = {
  // Positive / neutral
  NO_AGENT_EVIDENCE: 'NO_AGENT_EVIDENCE',
  OUT_OF_SCOPE_CRAWLER: 'OUT_OF_SCOPE_CRAWLER',
  NAME_ONLY: 'NAME_ONLY',
  SOURCE_RANGE_MATCH: 'SOURCE_RANGE_MATCH',
  DNS_MATCH: 'DNS_MATCH',
  OPERATOR_SIGNATURE_VALID: 'OPERATOR_SIGNATURE_VALID',
  APPROVED_INTERMEDIARY: 'APPROVED_INTERMEDIARY',

  // Unresolved / ambiguous / unsupported
  KEY_UNRESOLVED: 'KEY_UNRESOLVED',
  AMBIGUOUS_CLAIM: 'AMBIGUOUS_CLAIM',
  UNSUPPORTED_PROOF_FORMAT: 'UNSUPPORTED_PROOF_FORMAT',
  PROFILE_RETIRED: 'PROFILE_RETIRED',

  // Unavailable
  KEY_SOURCE_UNAVAILABLE: 'KEY_SOURCE_UNAVAILABLE',
  NETWORK_SOURCE_UNAVAILABLE: 'NETWORK_SOURCE_UNAVAILABLE',
  DNS_UNAVAILABLE: 'DNS_UNAVAILABLE',
  CAPTURE_INCOMPLETE: 'CAPTURE_INCOMPLETE',
  CLOCK_UNHEALTHY: 'CLOCK_UNHEALTHY',
  REPLAY_STORE_UNAVAILABLE: 'REPLAY_STORE_UNAVAILABLE',
  DIGEST_CHECK_UNAVAILABLE: 'DIGEST_CHECK_UNAVAILABLE',

  // Failures & conflicts
  PROFILE_SUSPENDED: 'PROFILE_SUSPENDED',
  KEY_REVOKED: 'KEY_REVOKED',
  SIGNATURE_REQUIRED: 'SIGNATURE_REQUIRED',
  SIGNATURE_INVALID: 'SIGNATURE_INVALID',
  SIGNATURE_EXPIRED: 'SIGNATURE_EXPIRED',
  SIGNATURE_FUTURE_CREATED: 'SIGNATURE_FUTURE_CREATED',
  SIGNATURE_INTERVAL_INVALID: 'SIGNATURE_INTERVAL_INVALID',
  ALGORITHM_PROHIBITED: 'ALGORITHM_PROHIBITED',
  MISSING_REQUIRED_COMPONENT: 'MISSING_REQUIRED_COMPONENT',
  DIGEST_MISMATCH: 'DIGEST_MISMATCH',
  PROOF_REPLAY: 'PROOF_REPLAY',
  SOURCE_RANGE_MISS: 'SOURCE_RANGE_MISS',
  DNS_MISMATCH: 'DNS_MISMATCH',
  SIGNER_CONFLICT: 'SIGNER_CONFLICT',
  EXCLUSIVE_RANGE_CONFLICT: 'EXCLUSIVE_RANGE_CONFLICT',
  INTERMEDIARY_UNAPPROVED: 'INTERMEDIARY_UNAPPROVED',
} as const;

export type ReasonCode = (typeof REASON_CODES)[keyof typeof REASON_CODES];

export interface CheckResult {
  id: string;
  role: CheckRole;
  method: string;
  outcome: CheckOutcome;
  scope: IdentityScope;
  reason: string;
  source?: string;
  revision?: string;
  checked_at: string;
  refreshed_at?: string;
  label?: string;
  signer?: string;
  covered?: string[];
  missing?: string[];
  details?: Record<string, unknown>;
}

export interface AssessmentIdentity {
  claim: string | null;
  claim_source: string | null;
  state: IdentityState;
  scope: IdentityScope;
  operator: string | null;
  product: string | null;
  instance: string | null;
}

export interface AssessmentBinding {
  state: BindingState;
  covered: string[];
  missing: string[];
  replay: ReplayState;
}

export interface AssessmentFindingSummary {
  finding_id: string;
  type: 'SIGNER_CONFLICT' | 'EXCLUSIVE_RANGE_CONFLICT';
  status: FindingStatus;
  reason: string;
  summary: string;
}

export interface AssessmentResponse {
  assessment_id: string;
  request_id: string;
  application: string;
  environment: string;
  observed_at: string;
  assessed_at: string;
  action: string;
  resource_class: string;
  identity: AssessmentIdentity;
  mode: SubmissionMode;
  latency_ms: number;
  reason: string;
  summary: string;
  checks: CheckResult[];
  binding: AssessmentBinding;
  findings: AssessmentFindingSummary[];
  limitations: string[];
  versions: {
    registry: string;
    profile: string;
    policy: string;
    verifier: string;
  };
}

export interface ApiErrorEnvelope {
  error: {
    code: string;
    correlation_id: string;
    retryable: boolean;
    message: string;
  };
}
