import { createHmac, randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import type { Redis } from 'ioredis';
import {
  canonicalFingerprint,
  type AssessmentFindingSummary,
  type AssessmentRequestInput,
  type AssessmentResponse,
  type DirectObservationInput,
} from '@aav/shared';
import { evaluateDecision } from '../engine/decision.js';
import type { IpRangeSource } from '../engine/network.js';
import type { DirectoryKey } from '../engine/signatures.js';
import { RegistryService } from './registry.js';

export interface AuthContext {
  orgId: string;
  appId: string;
  appName: string;
  environment: string;
  scopes: string[];
  retentionDays: number;
  rateLimitRps: number;
}

export class ApiHttpError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly retryable = false
  ) {
    super(message);
  }
}

export class AssessmentService {
  private readonly registry: RegistryService;

  constructor(
    private readonly pool: Pool,
    private readonly redis: Redis,
    private readonly verifierBuild = process.env.VERIFIER_BUILD || 'build.1'
  ) {
    this.registry = new RegistryService(pool);
  }

  /**
   * Floor a UTC Date to the start of its 5-minute window (DEC-05).
   */
  static fiveMinuteWindowStart(date: Date): Date {
    const ms = date.getTime();
    const windowMs = 5 * 60 * 1000;
    return new Date(Math.floor(ms / windowMs) * windowMs);
  }

  async submitAssessment(params: {
    auth: AuthContext;
    idempotencyKey: string;
    input: AssessmentRequestInput;
    now?: Date;
  }): Promise<{ response: AssessmentResponse; replayed: boolean }> {
    const started = Date.now();
    const now = params.now ?? new Date();
    const fingerprint = await canonicalFingerprint(params.input);

    // 1. Check 24h Idempotency-Key in DB (API-01, API-02)
    const idemRes = await this.pool.query<{
      assessment_id: string;
      request_id: string;
      request_fingerprint: string;
      observed_at: Date;
      assessed_at: Date;
      action: string;
      resource_class: string;
      mode: 'direct_api' | 'ingress_ref';
      identity: AssessmentResponse['identity'];
      reason: string;
      summary: string;
      checks: AssessmentResponse['checks'];
      binding: AssessmentResponse['binding'];
      findings: AssessmentFindingSummary[];
      limitations: string[];
      versions: AssessmentResponse['versions'];
      latency_ms: number;
    }>(
      `SELECT * FROM assessments
       WHERE org_id = $1 AND app_id = $2 AND environment = $3
         AND idempotency_key = $4
         AND assessed_at > NOW() - INTERVAL '24 hours'
         AND deleted_at IS NULL
       LIMIT 1`,
      [params.auth.orgId, params.auth.appId, params.auth.environment, params.idempotencyKey]
    );

    if (idemRes.rowCount && idemRes.rowCount > 0) {
      const existing = idemRes.rows[0];
      if (existing.request_fingerprint !== fingerprint) {
        throw new ApiHttpError(
          409,
          'IDEMPOTENCY_CONFLICT',
          'Idempotency-Key was already used with a different observation payload.'
        );
      }
      return {
        replayed: true,
        response: {
          assessment_id: existing.assessment_id,
          request_id: existing.request_id,
          application: params.auth.appName,
          environment: params.auth.environment,
          observed_at: existing.observed_at.toISOString(),
          assessed_at: existing.assessed_at.toISOString(),
          action: existing.action,
          resource_class: existing.resource_class,
          identity: existing.identity,
          mode: existing.mode,
          latency_ms: existing.latency_ms,
          reason: existing.reason,
          summary: existing.summary,
          checks: existing.checks,
          binding: existing.binding,
          findings: existing.findings,
          limitations: existing.limitations,
          versions: existing.versions,
        },
      };
    }

    // 2. Check retained request_id uniqueness (API-02)
    const reqCheck = await this.pool.query(
      `SELECT 1 FROM assessments
       WHERE org_id = $1 AND app_id = $2 AND environment = $3 AND request_id = $4`,
      [params.auth.orgId, params.auth.appId, params.auth.environment, params.input.request_id]
    );
    if (reqCheck.rowCount && reqCheck.rowCount > 0) {
      throw new ApiHttpError(
        409,
        'REQUEST_ID_CONFLICT',
        'request_id has already been assessed for this application and environment.'
      );
    }

    // 3. Resolve Direct vs At-Ingress path (OBS-04)
    let directObs: DirectObservationInput;
    let mode: 'direct_api' | 'ingress_ref' = 'direct_api';

    if ('ingress_ref' in params.input) {
      mode = 'ingress_ref';
      directObs = await this.validateAndUnpackIngressRef(params.auth, params.input, now);
    } else {
      directObs = params.input;
    }

    // 4. Resolve route policy
    const routeRes = await this.pool.query<{
      action: string;
      resource_class: string;
      critical_fields: string[];
      requires_body_digest: boolean;
      policy_version: string;
    }>(
      `SELECT action, resource_class, critical_fields, requires_body_digest, policy_version
       FROM route_policies
       WHERE app_id = $1
       ORDER BY id ASC`,
      [params.auth.appId]
    );

    const matchedRoute =
      routeRes.rows.find((r) => r.action === directObs.action) ??
      routeRes.rows[0] ?? {
        action: directObs.action ?? 'default.read',
        resource_class: 'resource',
        critical_fields: ['@method', '@authority', '@target-uri'],
        requires_body_digest: false,
        policy_version: 'read.1',
      };

    // 5. Load active profiles & trust sources
    const profiles = await this.registry.listApplicableProfiles(
      params.auth.orgId,
      params.auth.appId,
      params.auth.environment
    );

    const sourcesRes = await this.pool.query<{
      source_name: string;
      kind: string;
      current_revision: string;
      payload: Record<string, unknown>;
      last_refreshed_at: Date | null;
      expires_at: Date | null;
      status: string;
    }>(`SELECT source_name, kind, current_revision, payload, last_refreshed_at, expires_at, status FROM trust_sources`);

    const ipSources = new Map<string, IpRangeSource>();
    const keyDirectories = new Map<string, { keys: DirectoryKey[] | null; unavailable: boolean }>();

    for (const s of sourcesRes.rows) {
      if (s.kind === 'ip_ranges') {
        const rawPrefixes = (s.payload?.prefixes as Array<{ ipv4Prefix?: string; ipv6Prefix?: string }>) ?? [];
        const prefixes = rawPrefixes
          .map((p) => p.ipv4Prefix || p.ipv6Prefix)
          .filter((x): x is string => Boolean(x));
        ipSources.set(s.source_name, {
          source_name: s.source_name,
          revision: s.current_revision,
          refreshed_at: s.last_refreshed_at?.toISOString() ?? now.toISOString(),
          expires_at: s.expires_at?.toISOString() ?? new Date(0).toISOString(),
          status: s.status,
          prefixes,
        });
      } else if (s.kind === 'https_directory') {
        const expired = !s.expires_at || s.expires_at.getTime() <= now.getTime();
        const keys = (s.payload?.keys as DirectoryKey[]) ?? null;
        keyDirectories.set(s.source_name, {
          keys,
          unavailable: s.status === 'quarantined' || s.status === 'pending' || expired || !keys,
        });
      }
    }

    const revRes = await this.pool.query<{ signer: string; key_id: string }>(
      `SELECT signer, key_id FROM revoked_keys`
    );
    const revokedKeysBySigner = new Map<string, Set<string>>();
    for (const r of revRes.rows) {
      if (!revokedKeysBySigner.has(r.signer)) {
        revokedKeysBySigner.set(r.signer, new Set());
      }
      revokedKeysBySigner.get(r.signer)!.add(r.key_id);
    }

    // 6. Run deterministic decision engine
    const decision = await evaluateDecision(directObs, {
      profiles,
      ipSources,
      keyDirectories,
      revokedKeysBySigner,
      intermediaries: [],
      routeCriticalFields: matchedRoute.critical_fields,
      requiresBodyDigest: matchedRoute.requires_body_digest,
      clockHealthy: true,
      now,
      redis: this.redis,
    });

    const assessmentId = `as_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const latencyMs = Math.max(1, Date.now() - started);
    const expiresAt = new Date(now.getTime() + params.auth.retentionDays * 86400_000);
    const versions = {
      registry: 'r1',
      profile: decision.profileVersion,
      policy: matchedRoute.policy_version,
      verifier: this.verifierBuild,
    };

    // 7. Transactionally commit assessment + 5-min grouped finding (API-03, DEC-05)
    const findings: AssessmentFindingSummary[] = [];
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      if (decision.findingTrigger) {
        const winStart = AssessmentService.fiveMinuteWindowStart(now);
        const fRes = await client.query<{
          finding_id: string;
          status: 'open' | 'investigating' | 'resolved' | 'dismissed';
        }>(
          `INSERT INTO findings
            (finding_id, org_id, app_id, environment, profile_id, reason, window_start, status, event_count)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'open', 1)
           ON CONFLICT (org_id, app_id, environment, profile_id, reason, window_start)
           DO UPDATE SET event_count = findings.event_count + 1, updated_at = NOW()
           RETURNING finding_id, status`,
          [
            `fnd_${randomUUID().replace(/-/g, '').slice(0, 12)}`,
            params.auth.orgId,
            params.auth.appId,
            params.auth.environment,
            decision.findingTrigger.profileId,
            decision.findingTrigger.reason,
            winStart.toISOString(),
          ]
        );
        const fRow = fRes.rows[0];
        findings.push({
          finding_id: fRow.finding_id,
          type: decision.findingTrigger.type,
          status: fRow.status,
          reason: decision.findingTrigger.reason,
          summary: decision.summary,
        });
      }

      await client.query(
        `INSERT INTO assessments (
          assessment_id, org_id, app_id, environment, request_id,
          idempotency_key, request_fingerprint, observed_at, assessed_at,
          action, resource_class, mode, traffic_class, identity, reason,
          summary, checks, binding, findings, limitations, versions, latency_ms, expires_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'live',$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)`,
        [
          assessmentId,
          params.auth.orgId,
          params.auth.appId,
          params.auth.environment,
          params.input.request_id,
          params.idempotencyKey,
          fingerprint,
          params.input.observed_at,
          now.toISOString(),
          matchedRoute.action,
          matchedRoute.resource_class,
          mode,
          JSON.stringify(decision.identity),
          decision.reason,
          decision.summary,
          JSON.stringify(decision.checks),
          JSON.stringify(decision.binding),
          JSON.stringify(findings),
          JSON.stringify(decision.limitations),
          JSON.stringify(versions),
          latencyMs,
          expiresAt.toISOString(),
        ]
      );

      for (const f of findings) {
        await client.query(
          `INSERT INTO finding_events (id, finding_id, assessment_id) VALUES ($1, $2, $3)`,
          [`fe_${randomUUID().replace(/-/g, '').slice(0, 12)}`, f.finding_id, assessmentId]
        );
      }

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw new ApiHttpError(
        503,
        'ASSESSMENT_COMMIT_FAILED',
        'Failed to durably commit assessment.',
        true
      );
    } finally {
      client.release();
    }

    return {
      replayed: false,
      response: {
        assessment_id: assessmentId,
        request_id: params.input.request_id,
        application: params.auth.appName,
        environment: params.auth.environment,
        observed_at: params.input.observed_at,
        assessed_at: now.toISOString(),
        action: matchedRoute.action,
        resource_class: matchedRoute.resource_class,
        identity: decision.identity,
        mode,
        latency_ms: latencyMs,
        reason: decision.reason,
        summary: decision.summary,
        checks: decision.checks,
        binding: decision.binding,
        findings,
        limitations: decision.limitations,
        versions,
      },
    };
  }

  private async validateAndUnpackIngressRef(
    auth: AuthContext,
    input: Extract<AssessmentRequestInput, { ingress_ref: unknown }>,
    now: Date
  ): Promise<DirectObservationInput> {
    const secret = process.env.INGRESS_HMAC_SECRET || 'change-me-ingress-secret-for-dev-only';
    const parts = input.ingress_ref.token.split('.');
    if (parts.length !== 2) {
      throw new ApiHttpError(403, 'INVALID_INGRESS_REF', 'Malformed ingress reference token.');
    }
    const [payloadB64, sigHex] = parts;
    const expectedSig = createHmac('sha256', secret).update(payloadB64).digest('hex');
    if (sigHex !== expectedSig) {
      throw new ApiHttpError(403, 'INVALID_INGRESS_REF', 'Ingress reference signature mismatch.');
    }

    let payload: {
      jti: string;
      org_id: string;
      app_id: string;
      env: string;
      request_id: string;
      exp: number;
      http: DirectObservationInput['http'];
      capture: DirectObservationInput['capture'];
      source: DirectObservationInput['source'];
      body_digest?: DirectObservationInput['body_digest'];
    };
    try {
      payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    } catch {
      throw new ApiHttpError(400, 'INVALID_INGRESS_PAYLOAD', 'Corrupt ingress reference payload.');
    }

    if (
      payload.org_id !== auth.orgId ||
      payload.app_id !== auth.appId ||
      payload.env !== auth.environment ||
      payload.request_id !== input.request_id
    ) {
      throw new ApiHttpError(403, 'INGRESS_SCOPE_MISMATCH', 'Ingress reference binding mismatch.');
    }

    const nowSec = Math.floor(now.getTime() / 1000);
    if (nowSec >= payload.exp) {
      throw new ApiHttpError(409, 'INGRESS_REF_EXPIRED', 'Ingress reference expired (<60s limit).');
    }

    const refKey = `ingress_ref:${payload.jti}`;
    const used = await this.redis.set(refKey, '1', 'EX', 120, 'NX');
    if (used !== 'OK') {
      throw new ApiHttpError(409, 'INGRESS_REF_REUSED', 'Ingress reference already consumed.');
    }

    return {
      request_id: input.request_id,
      action: input.action,
      route: input.route,
      observed_at: input.observed_at,
      http: payload.http,
      capture: payload.capture,
      source: payload.source,
      body_digest: payload.body_digest,
    };
  }
}
