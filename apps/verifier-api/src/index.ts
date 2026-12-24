import { createPgPool, createRedisClient, runMigrations } from './db/index.js';
import { seedDatabase } from './db/seed.js';
import { buildApp } from './app.js';

async function main() {
  const pool = createPgPool();
  const redis = createRedisClient();

  await runMigrations(pool);
  await seedDatabase(pool);

  const app = buildApp(pool, redis);
  const port = Number(process.env.PORT || (process.env.VERCEL ? 3000 : 4000));
  await app.listen({ port, host: '0.0.0.0' });
  console.log(`AAV Verifier API listening on port ${port}`);
}

main().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
