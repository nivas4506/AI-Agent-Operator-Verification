import { z } from 'zod';

/**
 * Strict Zod schemas for Assessment API input validation (OBS-01..OBS-05, RES-01..RES-04).
 */

export const MAX_HEADER_PAIRS = 64;
export const MAX_BODY_BYTES = 64 * 1024; // 64 KiB

const utcIsoRegex = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

export const UtcTimestampSchema = z
  .string()
  .regex(utcIsoRegex, 'Timestamp must be valid UTC ISO-8601 ending in Z');

export const HeaderPairSchema = z.tuple([
  z.string().min(1).max(256),
  z.string().max(4096),
]);

export const HttpObservationSchema = z
  .object({
    method: z.string().min(1).max(16),
    scheme: z.enum(['http', 'https']),
    authority: z.string().min(1).max(512),
    target: z.string().min(1).max(8192),
    headers: z.array(HeaderPairSchema).max(MAX_HEADER_PAIRS),
  })
  .strict();

export const CaptureSchema = z
  .object({
    status: z.enum(['intact', 'incomplete']),
    reason: z.string().max(256).optional(),
    lost_fields: z.array(z.string().max(128)).max(32).optional(),
  })
  .strict();

export const SourceSchema = z
  .object({
    ip: z.string().min(3).max(64).optional(),
    origin: z.enum(['direct', 'trusted_proxy', 'ambiguous_proxy']),
    proxy_chain: z.array(z.string().max(256)).max(16).optional(),
  })
  .strict();

export const BodyDigestSchema = z
  .object({
    status: z.enum(['match', 'mismatch', 'unavailable', 'not_applicable']),
    algorithm: z.string().max(32).optional(),
    covered: z.boolean().optional(),
  })
  .strict();

export const DirectObservationSchema = z
  .object({
    request_id: z.string().min(1).max(128),
    action: z.string().min(1).max(128).optional(),
    route: z.string().min(1).max(256).optional(),
    observed_at: UtcTimestampSchema,
    http: HttpObservationSchema,
    capture: CaptureSchema,
    source: SourceSchema,
    body_digest: BodyDigestSchema.optional(),
  })
  .strict();

export const IngressReferenceSchema = z
  .object({
    request_id: z.string().min(1).max(128),
    action: z.string().min(1).max(128).optional(),
    route: z.string().min(1).max(256).optional(),
    observed_at: UtcTimestampSchema,
    ingress_ref: z.object({
      token: z.string().min(16).max(4096),
      verifier_id: z.string().min(1).max(128),
    }).strict(),
  })
  .strict();

/**
 * Mutually exclusive union: either direct observation OR ingress_ref, never mixed (OBS-04).
 */
export const AssessmentRequestSchema = z.union([
  DirectObservationSchema,
  IngressReferenceSchema,
]);

export type DirectObservationInput = z.infer<typeof DirectObservationSchema>;
export type IngressReferenceInput = z.infer<typeof IngressReferenceSchema>;
export type AssessmentRequestInput = z.infer<typeof AssessmentRequestSchema>;
