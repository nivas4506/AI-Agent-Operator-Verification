import { Pool } from 'pg';
import { Redis } from 'ioredis';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

export function createPgPool(connectionString?: string): Pool {
  return new Pool({
    connectionString:
      connectionString ||
      process.env.DATABASE_URL ||
      'postgres://aav:aav_dev_password@localhost:5432/aav',
    max: 20,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 2000,
  });
}

export function createRedisClient(url?: string): Redis {
  return new Redis(url || process.env.REDIS_URL || 'redis://localhost:6379', {
    maxRetriesPerRequest: 1,
    connectTimeout: 1000,
    commandTimeout: 500,
  });
}

export async function runMigrations(pool: Pool): Promise<void> {
  const sqlPath = join(__dirname, 'migrations', '001_initial.sql');
  const sql = readFileSync(sqlPath, 'utf8');
  await pool.query(sql);
}
