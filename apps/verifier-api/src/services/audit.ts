import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';

export interface AuditEntryInput {
  orgId: string;
  actor: string;
  operation: string;
  targetType: string;
  targetId: string;
  outcome: 'success' | 'denied' | 'error';
  reason?: string;
  details?: Record<string, unknown>;
  retentionDays?: number;
}

/**
 * Append an immutable, hash-chained audit record (SEC-05).
 */
export async function recordAudit(
  db: Pool | PoolClient,
  entry: AuditEntryInput
): Promise<string> {
  const id = `aud_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const retentionDays = entry.retentionDays ?? 90;
  const expiresAt = new Date(Date.now() + retentionDays * 86400_000).toISOString();

  const lastRes = await db.query<{ entry_hash: string }>(
    `SELECT entry_hash FROM audit_logs WHERE org_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`,
    [entry.orgId]
  );
  const prevHash = lastRes.rows[0]?.entry_hash ?? 'GENESIS';

  const payload = JSON.stringify({
    id,
    orgId: entry.orgId,
    actor: entry.actor,
    operation: entry.operation,
    targetType: entry.targetType,
    targetId: entry.targetId,
    outcome: entry.outcome,
    reason: entry.reason ?? null,
    details: entry.details ?? {},
    prevHash,
  });

  const entryHash = createHash('sha256').update(payload).digest('hex');

  await db.query(
    `INSERT INTO audit_logs
      (id, org_id, actor, operation, target_type, target_id, outcome, reason, details, prev_hash, entry_hash, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [
      id,
      entry.orgId,
      entry.actor,
      entry.operation,
      entry.targetType,
      entry.targetId,
      entry.outcome,
      entry.reason ?? null,
      JSON.stringify(entry.details ?? {}),
      prevHash,
      entryHash,
      expiresAt,
    ]
  );

  return id;
}
