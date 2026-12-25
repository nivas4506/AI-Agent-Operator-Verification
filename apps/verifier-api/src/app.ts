import Fastify, { type FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import type { Redis } from 'ioredis';
import {
  AssessmentRequestSchema,
  MAX_BODY_BYTES,
  type ApiErrorEnvelope,
} from '@aav/shared';
import { hashSecret } from './db/seed.js';
import { ApiHttpError, AssessmentService, type AuthContext } from './services/assessments.js';
import { recordAudit } from './services/audit.js';
import { RegistryService } from './services/registry.js';

export function buildApp(pool: Pool, redis: Redis): FastifyInstance {
  const app = Fastify({
    bodyLimit: MAX_BODY_BYTES,
    logger: false, // SEC-04: never log raw request headers/bodies
  });

  const assessmentSvc = new AssessmentService(pool, redis);
  const registrySvc = new RegistryService(pool);

  // Allow private console (localhost:4200 or configured CORS_ORIGIN) to query the Verifier API in browser
  const extraOrigins = new Set(
    (process.env.CORS_ORIGIN || '')
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean)
  );

  app.addHook('onRequest', async (req, reply) => {
    const origin = req.headers.origin;
    const allowed =
      origin === 'http://localhost:4200' ||
      origin === 'http://127.0.0.1:4200' ||
      (origin && (extraOrigins.has('*') || extraOrigins.has(origin)));
    if (allowed) {
      reply.header('Access-Control-Allow-Origin', origin);
      reply.header('Access-Control-Allow-Headers', 'Authorization, Content-Type, Idempotency-Key');
      reply.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      if (req.method === 'OPTIONS') {
        return reply.status(204).send();
      }
    }
  });

  // Uniform error envelope with opaque correlation_id (RES-04, API-04)
  app.setErrorHandler((err, _req, reply) => {
    const correlationId = `cor_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
    if (err instanceof ApiHttpError) {
      const body: ApiErrorEnvelope = {
        error: {
          code: err.code,
          correlation_id: correlationId,
          retryable: err.retryable,
          message: err.message,
        },
      };
      return reply.status(err.statusCode).send(body);
    }

    const fastifyErr = err as { statusCode?: number; code?: string };
    if (fastifyErr.statusCode === 413 || fastifyErr.code === 'FST_ERR_CTP_BODY_TOO_LARGE') {
      return reply.status(413).send({
        error: {
          code: 'PAYLOAD_TOO_LARGE',
          correlation_id: correlationId,
          retryable: false,
          message: 'Request body exceeds 64 KiB limit.',
        },
      });
    }

    return reply.status(500).send({
      error: {
        code: 'INTERNAL_ERROR',
        correlation_id: correlationId,
        retryable: true,
        message: 'An unexpected internal error occurred.',
      },
    });
  });

  app.get('/healthz', (_req, reply) => reply.send({ status: 'ok' }));

  app.get('/readyz', async (_req, reply) => {
    try {
      await pool.query('SELECT 1');
      await redis.ping();
      return { status: 'ready' };
    } catch {
      return reply.status(503).send({ status: 'unavailable' });
    }
  });

  async function authenticate(
    authHeader: string | undefined,
    requiredScope: string
  ): Promise<AuthContext> {
    if (!authHeader?.startsWith('Bearer ')) {
      throw new ApiHttpError(401, 'UNAUTHORIZED', 'Missing or invalid Bearer credential.');
    }
    const token = authHeader.slice(7).trim();
    const tokenHash = hashSecret(token);

    const res = await pool.query<{
      org_id: string;
      app_id: string;
      app_name: string;
      environment: string;
      scopes: string[];
      status: string;
      expires_at: Date | null;
      assessment_retention_days: number;
      rate_limit_rps: number;
    }>(
      `SELECT c.org_id, c.app_id, a.name AS app_name, a.environment,
              c.scopes, c.status, c.expires_at, a.assessment_retention_days, a.rate_limit_rps
       FROM app_credentials c
       JOIN applications a ON a.id = c.app_id
       WHERE c.key_hash = $1`,
      [tokenHash]
    );

    if (res.rowCount === 0) {
      throw new ApiHttpError(401, 'UNAUTHORIZED', 'Invalid credential.');
    }
    const row = res.rows[0];
    if (row.status === 'revoked' || (row.expires_at && row.expires_at.getTime() <= Date.now())) {
      throw new ApiHttpError(401, 'CREDENTIAL_REVOKED', 'Credential has been revoked or expired.');
    }
    if (!row.scopes.includes(requiredScope)) {
      throw new ApiHttpError(403, 'FORBIDDEN_SCOPE', `Missing required scope: ${requiredScope}`);
    }

    return {
      orgId: row.org_id,
      appId: row.app_id,
      appName: row.app_name,
      environment: row.environment,
      scopes: row.scopes,
      retentionDays: row.assessment_retention_days,
      rateLimitRps: row.rate_limit_rps,
    };
  }

  async function enforceRateLimit(auth: AuthContext): Promise<void> {
    const secBucket = Math.floor(Date.now() / 1000);
    const key = `rl:${auth.appId}:${secBucket}`;
    try {
      const count = await redis.incr(key);
      if (count === 1) await redis.expire(key, 2);
      if (count > auth.rateLimitRps) {
        throw new ApiHttpError(429, 'RATE_LIMIT_EXCEEDED', 'Per-application rate limit exceeded.', true);
      }
    } catch (err) {
      if (err instanceof ApiHttpError) throw err;
    }
  }

  // POST /v1/assessments (API-01..04, OBS-01..05)
  app.post('/v1/assessments', async (req, reply) => {
    const auth = await authenticate(req.headers.authorization, 'submit');
    await enforceRateLimit(auth);

    const idemKey = req.headers['idempotency-key'];
    if (!idemKey || typeof idemKey !== 'string' || idemKey.length > 128) {
      throw new ApiHttpError(400, 'MISSING_IDEMPOTENCY_KEY', 'Idempotency-Key header is required.');
    }

    const parsed = AssessmentRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ApiHttpError(
        400,
        'INVALID_OBSERVATION',
        parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')
      );
    }

    const { response, replayed } = await assessmentSvc.submitAssessment({
      auth,
      idempotencyKey: idemKey,
      input: parsed.data,
    });

    if (replayed) {
      reply.header('Idempotency-Replayed', 'true');
    }
    return reply.status(200).send(response);
  });

  // GET /v1/assessments/:id (RES-01, SEC-01, SEC-06)
  app.get<{ Params: { id: string } }>('/v1/assessments/:id', async (req, reply) => {
    const auth = await authenticate(req.headers.authorization, 'read');
    const res = await pool.query(
      `SELECT * FROM assessments
       WHERE assessment_id = $1 AND org_id = $2 AND app_id = $3 AND environment = $4
         AND deleted_at IS NULL AND expires_at > NOW()`,
      [req.params.id, auth.orgId, auth.appId, auth.environment]
    );
    if (res.rowCount === 0) {
      throw new ApiHttpError(404, 'NOT_FOUND', 'Assessment not found.');
    }
    const row = res.rows[0];
    return reply.send({
      assessment_id: row.assessment_id,
      request_id: row.request_id,
      application: auth.appName,
      environment: row.environment,
      observed_at: row.observed_at.toISOString(),
      assessed_at: row.assessed_at.toISOString(),
      action: row.action,
      resource_class: row.resource_class,
      identity: row.identity,
      mode: row.mode,
      latency_ms: row.latency_ms,
      reason: row.reason,
      summary: row.summary,
      checks: row.checks,
      binding: row.binding,
      findings: row.findings,
      limitations: row.limitations,
      versions: row.versions,
    });
  });

  // GET /v1/assessments (UX-03, UX-05)
  app.get('/v1/assessments', async (req) => {
    const auth = await authenticate(req.headers.authorization, 'investigate');
    const q = req.query as Record<string, string | undefined>;
    const limit = Math.min(100, Math.max(1, Number(q.limit || 50)));

    const res = await pool.query(
      `SELECT assessment_id, request_id, observed_at, assessed_at, action, resource_class,
              mode, identity, reason, summary, binding, findings, limitations, versions, latency_ms
       FROM assessments
       WHERE org_id = $1 AND app_id = $2 AND environment = $3
         AND deleted_at IS NULL AND expires_at > NOW()
         AND ($4::text IS NULL OR request_id = $4)
         AND ($5::text IS NULL OR identity->>'state' = $5)
       ORDER BY assessed_at DESC, assessment_id DESC
       LIMIT $6`,
      [auth.orgId, auth.appId, auth.environment, q.request_id ?? null, q.state ?? null, limit]
    );

    return { items: res.rows, count: res.rowCount };
  });

  // GET /v1/profiles
  app.get('/v1/profiles', async (req) => {
    const auth = await authenticate(req.headers.authorization, 'read');
    const profiles = await registrySvc.listApplicableProfiles(
      auth.orgId,
      auth.appId,
      auth.environment
    );
    return { profiles };
  });

  // GET /v1/findings
  app.get('/v1/findings', async (req) => {
    const auth = await authenticate(req.headers.authorization, 'investigate');
    const res = await pool.query(
      `SELECT * FROM findings
       WHERE org_id = $1 AND app_id = $2 AND environment = $3
       ORDER BY window_start DESC, finding_id DESC
       LIMIT 100`,
      [auth.orgId, auth.appId, auth.environment]
    );
    return { findings: res.rows };
  });

  // POST /v1/findings/:id/transition (DEC-06)
  app.post<{ Params: { id: string } }>('/v1/findings/:id/transition', async (req) => {
    const auth = await authenticate(req.headers.authorization, 'investigate');
    const body = req.body as { status: string; actor: string; reason: string };
    if (!body?.status || !body?.actor || !body?.reason) {
      throw new ApiHttpError(400, 'INVALID_TRANSITION', 'status, actor, and reason are required.');
    }
    const res = await pool.query(
      `UPDATE findings
       SET status = $1, owner = $2, last_reason = $3, updated_at = NOW()
       WHERE finding_id = $4 AND org_id = $5
       RETURNING *`,
      [body.status, body.actor, body.reason, req.params.id, auth.orgId]
    );
    if (res.rowCount === 0) {
      throw new ApiHttpError(404, 'FINDING_NOT_FOUND', 'Finding not found.');
    }
    await recordAudit(pool, {
      orgId: auth.orgId,
      actor: body.actor,
      operation: `finding.transition.${body.status}`,
      targetType: 'finding',
      targetId: req.params.id,
      outcome: 'success',
      reason: body.reason,
    });
    return { finding: res.rows[0] };
  });

  return app;
}
