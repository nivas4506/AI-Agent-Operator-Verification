import { createHmac, randomUUID } from 'node:crypto';
import type {
  ApiErrorEnvelope,
  AssessmentRequestInput,
  AssessmentResponse,
  DirectObservationInput,
} from '@aav/shared';

export interface AavClientOptions {
  baseUrl: string;
  apiKey: string;
  deadlineMs?: number; // Default 4000ms (RES-04)
  maxRetries?: number; // Default 2 (RES-04)
}

export class AavSdkError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    public readonly correlationId: string,
    public readonly retryable: boolean,
    message: string
  ) {
    super(message);
  }
}

/**
 * Typed Server SDK for AI Agent Operator Verification (UX-01, RES-04).
 * - Default 4s deadline, max 2 retries on eligible transport/429/503 errors
 * - Honors Retry-After header
 * - Never retries a completed assessment (HTTP 200)
 */
export class AavClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly deadlineMs: number;
  private readonly maxRetries: number;

  constructor(opts: AavClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.apiKey = opts.apiKey;
    this.deadlineMs = opts.deadlineMs ?? 4000;
    this.maxRetries = opts.maxRetries ?? 2;
  }

  async submitAssessment(
    input: AssessmentRequestInput,
    idempotencyKey = `idk_${randomUUID()}`
  ): Promise<AssessmentResponse> {
    const startTime = Date.now();
    let attempt = 0;

    while (true) {
      const elapsed = Date.now() - startTime;
      const remaining = this.deadlineMs - elapsed;
      if (remaining <= 50) {
        throw new AavSdkError(
          504,
          'SDK_DEADLINE_EXCEEDED',
          `sdk_${randomUUID().slice(0, 8)}`,
          false,
          'Remaining SDK deadline budget insufficient.'
        );
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), remaining);

      try {
        const res = await fetch(`${this.baseUrl}/v1/assessments`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${this.apiKey}`,
            'Idempotency-Key': idempotencyKey,
          },
          body: JSON.stringify(input),
          signal: controller.signal,
        });

        clearTimeout(timer);

        if (res.status === 200) {
          return (await res.json()) as AssessmentResponse;
        }

        const errBody = (await res.json().catch(() => null)) as ApiErrorEnvelope | null;
        const code = errBody?.error?.code ?? 'HTTP_ERROR';
        const correlationId = errBody?.error?.correlation_id ?? 'unknown';
        const retryable = res.status === 429 || res.status === 503;

        if (retryable && attempt < this.maxRetries) {
          attempt++;
          const retryAfter = Number(res.headers.get('retry-after') || '0');
          const backoffMs = Math.min(
            retryAfter > 0 ? retryAfter * 1000 : 100 * 2 ** attempt,
            Math.max(0, this.deadlineMs - (Date.now() - startTime) - 50)
          );
          if (backoffMs > 0) {
            await new Promise((r) => setTimeout(r, backoffMs));
            continue;
          }
        }

        throw new AavSdkError(
          res.status,
          code,
          correlationId,
          retryable,
          errBody?.error?.message ?? `Verifier returned HTTP ${res.status}`
        );
      } catch (err) {
        clearTimeout(timer);
        if (err instanceof AavSdkError) throw err;

        if (attempt < this.maxRetries && Date.now() - startTime < this.deadlineMs - 100) {
          attempt++;
          await new Promise((r) => setTimeout(r, 100 * 2 ** attempt));
          continue;
        }
        throw new AavSdkError(
          503,
          'TRANSPORT_ERROR',
          `sdk_${randomUUID().slice(0, 8)}`,
          true,
          err instanceof Error ? err.message : 'Transport failure'
        );
      }
    }
  }

  async getAssessment(assessmentId: string): Promise<AssessmentResponse> {
    const res = await fetch(`${this.baseUrl}/v1/assessments/${encodeURIComponent(assessmentId)}`, {
      headers: { Authorization: `Bearer ${this.apiKey}` },
    });
    if (!res.ok) {
      const errBody = (await res.json().catch(() => null)) as ApiErrorEnvelope | null;
      throw new AavSdkError(
        res.status,
        errBody?.error?.code ?? 'HTTP_ERROR',
        errBody?.error?.correlation_id ?? 'unknown',
        false,
        errBody?.error?.message ?? `HTTP ${res.status}`
      );
    }
    return (await res.json()) as AssessmentResponse;
  }
}

/**
 * Helper for At-Ingress local verifier to mint a <60s single-use ingress reference (OBS-04).
 */
export function buildIngressRefToken(params: {
  secret: string;
  orgId: string;
  appId: string;
  env: string;
  requestId: string;
  http: DirectObservationInput['http'];
  capture: DirectObservationInput['capture'];
  source: DirectObservationInput['source'];
  bodyDigest?: DirectObservationInput['body_digest'];
  ttlSec?: number;
}): string {
  const exp = Math.floor(Date.now() / 1000) + Math.min(59, params.ttlSec ?? 30);
  const payload = {
    jti: randomUUID(),
    org_id: params.orgId,
    app_id: params.appId,
    env: params.env,
    request_id: params.requestId,
    exp,
    http: params.http,
    capture: params.capture,
    source: params.source,
    body_digest: params.bodyDigest,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sigHex = createHmac('sha256', params.secret).update(payloadB64).digest('hex');
  return `${payloadB64}.${sigHex}`;
}

/**
 * Generic framework middleware helper (UX-02).
 * Captures original HTTP request components without altering the app's own access policy.
 */
export function captureNodeRequest(req: {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  url?: string;
  socket?: { remoteAddress?: string };
}): Omit<DirectObservationInput, 'request_id' | 'observed_at'> {
  const headers: Array<[string, string]> = [];
  for (const [k, v] of Object.entries(req.headers)) {
    if (v === undefined) continue;
    if (Array.isArray(v)) {
      for (const item of v) headers.push([k, item]);
    } else {
      headers.push([k, v]);
    }
  }
  const host = (req.headers.host as string) || 'localhost';
  return {
    http: {
      method: (req.method || 'GET').toUpperCase(),
      scheme: 'https',
      authority: host,
      target: req.url || '/',
      headers: headers.slice(0, 64),
    },
    capture: { status: 'intact' },
    source: {
      ip: req.socket?.remoteAddress,
      origin: 'direct',
    },
  };
}
