import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { recordAudit } from './audit.js';
import type { ProfileStatus } from '@aav/shared';

export interface ProfileConfig {
  token_rules?: Array<{
    header: string;
    pattern: string;
    exact_token?: string;
    match_type: 'exact_product' | 'exact_string' | 'quoted_signer';
  }>;
  signer_ids?: string[];
  directory_source?: string;
  ip_source?: string;
  ip_role?: 'required' | 'advisory';
  ip_exhaustive?: boolean;
  dns_suffixes?: string[];
  dns_role?: 'required' | 'advisory';
  network_group_mode?: 'alternative' | 'joint';
  allow_network_only?: boolean;
  signature_required?: boolean;
  signature_formats?: Array<'web-bot-auth-dict' | 'web-bot-auth-g' | 'legacy'>;
  allowed_algorithms?: string[];
  required_components?: string[];
  max_lifetime_sec?: number;
  require_single_use_nonce?: boolean;
  require_body_digest?: boolean;
}

export interface ActiveProfile {
  profile_id: string;
  org_id: string | null;
  app_id: string | null;
  environment: string | null;
  operator_id: string;
  operator_slug: string;
  product_id: string | null;
  product_slug: string | null;
  execution_mode: string;
  status: ProfileStatus;
  active_revision: number | null;
  is_crawler_excluded: boolean;
  is_exclusive: boolean;
  config: ProfileConfig;
}

/**
 * Registry service implementing REG-01..REG-07 & SET-05:
 * - Dual-control staging & approval (no self-approval, stale-revision check)
 * - Atomic publish & rollback
 * - Emergency suspension & retirement
 */
export class RegistryService {
  constructor(private readonly pool: Pool) {}

  async listApplicableProfiles(
    orgId: string,
    appId: string,
    environment: string
  ): Promise<ActiveProfile[]> {
    const res = await this.pool.query<{
      profile_id: string;
      org_id: string | null;
      app_id: string | null;
      environment: string | null;
      operator_id: string;
      operator_slug: string;
      product_id: string | null;
      product_slug: string | null;
      execution_mode: string;
      status: ProfileStatus;
      active_revision: number | null;
      is_crawler_excluded: boolean;
      is_exclusive: boolean;
      config: ProfileConfig | null;
    }>(
      `SELECT
         p.id AS profile_id, p.org_id, p.app_id, p.environment,
         p.operator_id, o.slug AS operator_slug,
         p.product_id, pr.slug AS product_slug,
         p.execution_mode, p.status, p.active_revision,
         p.is_crawler_excluded, p.is_exclusive,
         r.config
       FROM profiles p
       JOIN operators o ON o.id = p.operator_id
       LEFT JOIN products pr ON pr.id = p.product_id
       LEFT JOIN profile_revisions r
         ON r.profile_id = p.id AND r.revision = p.active_revision
       WHERE (p.org_id IS NULL OR (p.org_id = $1 AND (p.app_id IS NULL OR p.app_id = $2) AND (p.environment IS NULL OR p.environment = $3)))
         AND p.status IN ('published', 'suspended', 'retired')
       ORDER BY p.id ASC`,
      [orgId, appId, environment]
    );

    return res.rows.map((row) => ({
      ...row,
      config: row.config ?? {},
    }));
  }

  async proposeRevision(input: {
    profileId: string;
    orgId: string;
    actor: string;
    baseRevision: number | null;
    config: ProfileConfig;
    citations: string[];
    reason: string;
  }): Promise<{ revision: number }> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const profRes = await client.query<{ active_revision: number | null }>(
        `SELECT active_revision FROM profiles WHERE id = $1 FOR UPDATE`,
        [input.profileId]
      );
      if (profRes.rowCount === 0) {
        throw new Error('PROFILE_NOT_FOUND');
      }
      const currentActive = profRes.rows[0].active_revision;
      if (input.baseRevision !== currentActive) {
        throw new Error('STALE_BASE_REVISION');
      }

      const maxRes = await client.query<{ max_rev: number | null }>(
        `SELECT MAX(revision) AS max_rev FROM profile_revisions WHERE profile_id = $1`,
        [input.profileId]
      );
      const nextRev = (maxRes.rows[0]?.max_rev ?? 0) + 1;
      const revId = `rev_${randomUUID().replace(/-/g, '').slice(0, 12)}`;

      await client.query(
        `INSERT INTO profile_revisions
          (id, profile_id, revision, status, config, citations, proposed_by)
         VALUES ($1, $2, $3, 'pending', $4, $5, $6)`,
        [
          revId,
          input.profileId,
          nextRev,
          JSON.stringify(input.config),
          JSON.stringify(input.citations),
          input.actor,
        ]
      );

      await recordAudit(client, {
        orgId: input.orgId,
        actor: input.actor,
        operation: 'profile.propose_revision',
        targetType: 'profile',
        targetId: input.profileId,
        outcome: 'success',
        reason: input.reason,
        details: { revision: nextRev },
      });

      await client.query('COMMIT');
      return { revision: nextRev };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async approveAndPublish(input: {
    profileId: string;
    revision: number;
    orgId: string;
    reviewer: string;
    reason: string;
  }): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const revRes = await client.query<{
        status: string;
        proposed_by: string;
      }>(
        `SELECT status, proposed_by FROM profile_revisions
         WHERE profile_id = $1 AND revision = $2 FOR UPDATE`,
        [input.profileId, input.revision]
      );
      if (revRes.rowCount === 0) {
        throw new Error('REVISION_NOT_FOUND');
      }
      const rev = revRes.rows[0];
      if (rev.proposed_by === input.reviewer) {
        throw new Error('SELF_APPROVAL_FORBIDDEN');
      }
      if (rev.status !== 'pending') {
        throw new Error('REVISION_NOT_PENDING');
      }

      await client.query(
        `UPDATE profile_revisions
         SET status = 'approved', reviewed_by = $3, reviewed_at = NOW(), review_reason = $4
         WHERE profile_id = $1 AND revision = $2`,
        [input.profileId, input.revision, input.reviewer, input.reason]
      );

      await client.query(
        `UPDATE profiles
         SET status = 'published', active_revision = $2, updated_at = NOW()
         WHERE id = $1`,
        [input.profileId, input.revision]
      );

      await recordAudit(client, {
        orgId: input.orgId,
        actor: input.reviewer,
        operation: 'profile.approve_publish',
        targetType: 'profile',
        targetId: input.profileId,
        outcome: 'success',
        reason: input.reason,
        details: { revision: input.revision },
      });

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async setProfileStatus(input: {
    profileId: string;
    orgId: string;
    actor: string;
    status: 'suspended' | 'retired' | 'published';
    reason: string;
  }): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `UPDATE profiles SET status = $2, updated_at = NOW() WHERE id = $1`,
        [input.profileId, input.status]
      );
      await recordAudit(client, {
        orgId: input.orgId,
        actor: input.actor,
        operation: `profile.set_status.${input.status}`,
        targetType: 'profile',
        targetId: input.profileId,
        outcome: 'success',
        reason: input.reason,
      });
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }
}
