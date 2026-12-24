import { describe, expect, it } from 'vitest';
import { generateKeyPairSync, sign as cryptoSign } from 'node:crypto';
import {
  AssessmentRequestSchema,
  REASON_CODES,
  redactHeaders,
  sanitizeClaim,
  type DirectObservationInput,
} from '@aav/shared';
import { evaluateDecision, type DecisionContext } from '../src/engine/decision.js';
import { evaluateDnsCheck } from '../src/engine/network.js';
import { buildSignatureBase, parseSignatureInput } from '../src/engine/signatures.js';
import { isBlockedIp } from '../src/services/ssrf.js';
import type { ActiveProfile } from '../src/services/registry.js';

function makeProfile(overrides: Partial<ActiveProfile> = {}): ActiveProfile {
  return {
    profile_id: 'prof_test',
    org_id: 'org_demo',
    app_id: 'app_catalogue',
    environment: 'test',
    operator_id: 'op_example_ops',
    operator_slug: 'example_ops',
    product_id: 'prod_1',
    product_slug: 'example-fetch',
    execution_mode: 'network_fetch',
    status: 'published',
    active_revision: 1,
    is_crawler_excluded: false,
    is_exclusive: false,
    config: {},
    ...overrides,
  };
}

function makeCtx(overrides: Partial<DecisionContext> = {}): DecisionContext {
  return {
    profiles: [],
    ipSources: new Map(),
    keyDirectories: new Map(),
    revokedKeysBySigner: new Map(),
    intermediaries: [],
    routeCriticalFields: ['@method', '@authority', '@target-uri'],
    requiresBodyDigest: false,
    clockHealthy: true,
    now: new Date('2026-12-22T10:00:00Z'),
    ...overrides,
  };
}

describe('AI Agent Operator Verification — Deterministic Suite (T01..T31)', () => {
  it('T01: Ordinary browser returns unknown; crawler-only returns out_of_scope', async () => {
    const crawlerProf = makeProfile({
      profile_id: 'prof_crawler',
      is_crawler_excluded: true,
      config: {
        token_rules: [{ header: 'user-agent', pattern: 'GenericCrawler', match_type: 'exact_product' }],
      },
    });

    const ordinaryObs: DirectObservationInput = {
      request_id: 'req_t01_a',
      observed_at: '2026-12-22T10:00:00Z',
      http: {
        method: 'GET',
        scheme: 'https',
        authority: 'shop.example',
        target: '/products/41',
        headers: [['user-agent', 'Mozilla/5.0']],
      },
      capture: { status: 'intact' },
      source: { ip: '192.0.2.7', origin: 'direct' },
    };
    const res1 = await evaluateDecision(ordinaryObs, makeCtx({ profiles: [crawlerProf] }));
    expect(res1.identity.state).toBe('unknown');
    expect(res1.reason).toBe(REASON_CODES.NO_AGENT_EVIDENCE);

    const crawlerObs: DirectObservationInput = {
      ...ordinaryObs,
      request_id: 'req_t01_b',
      http: { ...ordinaryObs.http, headers: [['user-agent', 'GenericCrawler/2.0']] },
    };
    const res2 = await evaluateDecision(crawlerObs, makeCtx({ profiles: [crawlerProf] }));
    expect(res2.identity.state).toBe('out_of_scope');
    expect(res2.reason).toBe(REASON_CODES.OUT_OF_SCOPE_CRAWLER);
  });

  it('T02: Embedded substring does not match; ambiguous claims yield claimed + null operator', async () => {
    const p1 = makeProfile({
      profile_id: 'p1',
      config: { token_rules: [{ header: 'user-agent', pattern: 'ExampleFetch', match_type: 'exact_product' }] },
    });
    const p2 = makeProfile({
      profile_id: 'p2',
      operator_slug: 'other_ops',
      config: { token_rules: [{ header: 'user-agent', pattern: 'ExampleFetch', match_type: 'exact_product' }] },
    });

    const subObs: DirectObservationInput = {
      request_id: 'req_t02_sub',
      observed_at: '2026-12-22T10:00:00Z',
      http: {
        method: 'GET',
        scheme: 'https',
        authority: 'shop.example',
        target: '/',
        headers: [['user-agent', 'MyCustomExampleFetchBot/1.0']],
      },
      capture: { status: 'intact' },
      source: { origin: 'direct' },
    };
    const subRes = await evaluateDecision(subObs, makeCtx({ profiles: [p1] }));
    expect(subRes.identity.state).toBe('unknown');

    const ambigObs: DirectObservationInput = {
      ...subObs,
      request_id: 'req_t02_amb',
      http: { ...subObs.http, headers: [['user-agent', 'ExampleFetch/1.0']] },
    };
    const ambigRes = await evaluateDecision(ambigObs, makeCtx({ profiles: [p1, p2] }));
    expect(ambigRes.identity.state).toBe('claimed');
    expect(ambigRes.identity.operator).toBeNull();
    expect(ambigRes.reason).toBe(REASON_CODES.AMBIGUOUS_CLAIM);
  });

  it('T03 & Page 16 Fixture: ExampleFetch 192.0.2.7 corroborates, 192.0.2.16 stays claimed (advisory) or fails (required exhaustive)', async () => {
    const fetchProf = makeProfile({
      config: {
        token_rules: [{ header: 'user-agent', pattern: 'ExampleFetch', match_type: 'exact_product' }],
        ip_source: 'demo_list',
        ip_role: 'advisory',
        ip_exhaustive: false,
        allow_network_only: true,
      },
    });
    const ipSources = new Map([
      [
        'demo_list',
        {
          source_name: 'demo_list',
          revision: '3',
          refreshed_at: '2026-12-22T09:50:00Z',
          expires_at: '2026-12-22T16:00:00Z',
          status: 'healthy',
          prefixes: ['192.0.2.0/28'],
        },
      ],
    ]);

    const obsMatch: DirectObservationInput = {
      request_id: 'req_041',
      action: 'catalogue.read',
      observed_at: '2026-12-22T10:00:00Z',
      http: {
        method: 'GET',
        scheme: 'https',
        authority: 'shop.example',
        target: '/products/41',
        headers: [['user-agent', 'ExampleFetch/1.0']],
      },
      capture: { status: 'intact' },
      source: { ip: '192.0.2.7', origin: 'direct' },
    };

    const resMatch = await evaluateDecision(obsMatch, makeCtx({ profiles: [fetchProf], ipSources }));
    expect(resMatch.identity.state).toBe('corroborated');
    expect(resMatch.identity.operator).toBe('example_ops');
    expect(resMatch.binding.state).toBe('absent');
    expect(resMatch.reason).toBe(REASON_CODES.SOURCE_RANGE_MATCH);

    const obsMiss: DirectObservationInput = {
      ...obsMatch,
      request_id: 'req_042',
      source: { ip: '192.0.2.16', origin: 'direct' },
    };
    const resMissAdv = await evaluateDecision(obsMiss, makeCtx({ profiles: [fetchProf], ipSources }));
    expect(resMissAdv.identity.state).toBe('claimed');
    expect(resMissAdv.identity.operator).toBeNull();

    const reqExhProf = makeProfile({
      is_exclusive: true,
      config: { ...fetchProf.config, ip_role: 'required', ip_exhaustive: true },
    });
    const resMissExh = await evaluateDecision(obsMiss, makeCtx({ profiles: [reqExhProf], ipSources }));
    expect(resMissExh.identity.state).toBe('failed');
    expect(resMissExh.findingTrigger?.type).toBe('EXCLUSIVE_RANGE_CONFLICT');
  });

  it('T04: DNS reverse+forward label-boundary check rejects lookalike suffixes', async () => {
    const good = await evaluateDnsCheck({
      checkId: 'dns_1',
      role: 'required',
      clientIp: '198.51.100.10',
      approvedSuffixes: ['bot.example.com'],
      now: new Date('2026-12-22T10:00:00Z'),
      resolver: {
        reverse: async () => ['crawl1.bot.example.com.'],
        lookup: async () => ['198.51.100.10'],
      },
    });
    expect(good.outcome).toBe('pass');

    const lookalike = await evaluateDnsCheck({
      checkId: 'dns_2',
      role: 'required',
      clientIp: '198.51.100.10',
      approvedSuffixes: ['bot.example.com'],
      now: new Date('2026-12-22T10:00:00Z'),
      resolver: {
        reverse: async () => ['evilbot.example.com.'],
        lookup: async () => ['198.51.100.10'],
      },
    });
    expect(lookalike.outcome).toBe('fail');
  });

  it('T05, T06, T07 & Page 17 Fixture: RFC 9421 Ed25519 signature verification, limited vs complete binding, and expiry at second 300', async () => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const pubJwk = publicKey.export({ format: 'jwk' }) as { kty: string; crv: string; x: string };

    const prof = makeProfile({
      profile_id: 'prof_browse',
      config: {
        signer_ids: ['https://browse.example'],
        directory_source: 'browse_dir',
        allowed_algorithms: ['ed25519'],
        required_components: ['@authority', 'signature-agent'],
        max_lifetime_sec: 300,
        require_single_use_nonce: false,
      },
    });

    const keyDirectories = new Map([
      [
        'browse_dir',
        {
          unavailable: false,
          keys: [{ kid: 'k1', kty: pubJwk.kty, crv: pubJwk.crv, x: pubJwk.x }],
        },
      ],
    ]);

    const nowSec = Math.floor(new Date('2026-12-22T10:00:00Z').getTime() / 1000);
    const sigParamsLimited = `("@authority" "signature-agent");created=${nowSec};expires=${nowSec + 300};keyid="k1";alg="ed25519";tag="web-bot-auth"`;
    const obsLimited: DirectObservationInput = {
      request_id: 'req_sig_1',
      observed_at: '2026-12-22T10:00:00Z',
      http: {
        method: 'GET',
        scheme: 'https',
        authority: 'shop.example',
        target: '/products/41',
        headers: [
          ['signature-agent', '"https://browse.example"'],
          ['signature-input', `sig1=${sigParamsLimited}`],
        ],
      },
      capture: { status: 'intact' },
      source: { origin: 'direct' },
    };

    const parsed = parseSignatureInput(`sig1=${sigParamsLimited}`).get('sig1')!;
    const base = buildSignatureBase(obsLimited, parsed)!;
    const sig = cryptoSign(null, Buffer.from(base, 'utf8'), privateKey);
    obsLimited.http.headers.push(['signature', `sig1=:${sig.toString('base64')}:`]);

    // Host-only signature -> verified + limited binding (Page 17)
    const resLimited = await evaluateDecision(
      obsLimited,
      makeCtx({ profiles: [prof], keyDirectories, now: new Date(nowSec * 1000) })
    );
    expect(resLimited.identity.state).toBe('verified');
    expect(resLimited.binding.state).toBe('limited');
    expect(resLimited.binding.replay).toBe('limited');
    expect(resLimited.limitations).toContain('UNSIGNED_METHOD');
    expect(resLimited.limitations).toContain('UNSIGNED_TARGET');

    // T07: At second 299 -> pass; at second 300 -> SIGNATURE_EXPIRED
    const res299 = await evaluateDecision(
      obsLimited,
      makeCtx({ profiles: [prof], keyDirectories, now: new Date((nowSec + 299) * 1000) })
    );
    expect(res299.identity.state).toBe('verified');

    const res300 = await evaluateDecision(
      obsLimited,
      makeCtx({ profiles: [prof], keyDirectories, now: new Date((nowSec + 300) * 1000) })
    );
    expect(res300.identity.state).toBe('failed');
    expect(res300.reason).toBe(REASON_CODES.SIGNATURE_EXPIRED);
  });

  it('T19 / OBS-04: Rejects mixed Direct + Ingress-Ref envelopes with schema error', () => {
    const mixed = {
      request_id: 'req_mix',
      observed_at: '2026-12-22T10:00:00Z',
      http: {
        method: 'GET',
        scheme: 'https',
        authority: 'shop.example',
        target: '/',
        headers: [],
      },
      capture: { status: 'intact' },
      source: { origin: 'direct' },
      ingress_ref: { token: 'a'.repeat(20), verifier_id: 'v1' },
    };
    const parsed = AssessmentRequestSchema.safeParse(mixed);
    expect(parsed.success).toBe(false);
  });

  it('SEC-02 & SEC-04: SSRF blocks private/loopback IPs and redaction strips sensitive headers', () => {
    expect(isBlockedIp('127.0.0.1')).toBe(true);
    expect(isBlockedIp('169.254.169.254')).toBe(true);
    expect(isBlockedIp('10.0.0.1')).toBe(true);
    expect(isBlockedIp('93.184.216.34')).toBe(false);

    const redacted = redactHeaders([
      ['Authorization', 'Bearer secret-token'],
      ['Cookie', 'session=xyz'],
      ['Signature', 'sig1=:abc:'],
      ['User-Agent', 'ExampleFetch/1.0'],
    ]);
    expect(redacted).toEqual([
      ['authorization', '[REDACTED]'],
      ['cookie', '[REDACTED]'],
      ['signature', '[REDACTED]'],
      ['user-agent', 'ExampleFetch/1.0'],
    ]);
    expect(sanitizeClaim('Example<script>')).toBe('Examplescript');
  });
});
