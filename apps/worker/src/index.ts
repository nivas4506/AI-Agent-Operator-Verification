import { Pool } from 'pg';

const pool = new Pool({
  connectionString:
    process.env.DATABASE_URL || 'postgres://aav:aav_dev_password@localhost:5432/aav',
});

/**
 * Purge expired assessments and audit logs (SEC-06).
 * - Soft-delete expired assessments immediately
 * - Hard-purge after 24h grace window
 */
export async function runRetentionPurge(db: Pool): Promise<{ softDeleted: number; purged: number }> {
  const softRes = await db.query(
    `UPDATE assessments
     SET deleted_at = NOW()
     WHERE deleted_at IS NULL AND expires_at <= NOW()`
  );

  const purgeRes = await db.query(
    `DELETE FROM assessments
     WHERE deleted_at IS NOT NULL AND deleted_at <= NOW() - INTERVAL '24 hours'`
  );

  await db.query(`DELETE FROM audit_logs WHERE expires_at <= NOW()`);

  return {
    softDeleted: softRes.rowCount ?? 0,
    purged: purgeRes.rowCount ?? 0,
  };
}

/**
 * Mark trust sources whose hard expiry has passed (NET-05).
 */
export async function updateSourceFreshness(db: Pool): Promise<void> {
  await db.query(
    `UPDATE trust_sources
     SET status = 'expired'
     WHERE status IN ('healthy', 'stale') AND expires_at IS NOT NULL AND expires_at <= NOW()`
  );
  await db.query(
    `UPDATE trust_sources
     SET status = 'stale'
     WHERE status = 'healthy' AND next_refresh_at IS NOT NULL AND next_refresh_at <= NOW()
       AND (expires_at IS NULL OR expires_at > NOW())`
  );
}

async function tick() {
  try {
    await updateSourceFreshness(pool);
    await runRetentionPurge(pool);
  } catch (err) {
    console.error('Worker tick error:', err);
  }
}

if (process.env.NODE_ENV !== 'test') {
  console.log('AAV Background Worker started');
  tick();
  setInterval(tick, 60_000);
}
