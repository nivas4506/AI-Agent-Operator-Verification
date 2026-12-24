import Fastify, { type FastifyRequest } from 'fastify';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { AavClient, captureNodeRequest } from '@aav/sdk';

export interface CatalogueItem {
  slug: string;
  name: string;
  priceInr: number;
  inStock: boolean;
  specs: string;
}

export const DEFAULT_ITEMS: CatalogueItem[] = [
  { slug: 'juniper-13', name: 'Juniper 13', priceInr: 32000, inStock: true, specs: '13.3" IPS, 16GB RAM, 512GB SSD' },
  { slug: 'cedar-14', name: 'Cedar 14', priceInr: 36500, inStock: true, specs: '14" FHD, 16GB RAM, 512GB SSD' },
  { slug: 'birch-15', name: 'Birch 15', priceInr: 39000, inStock: true, specs: '15.6" FHD, 16GB RAM, 1TB SSD' },
  { slug: 'hazel-14', name: 'Hazel 14', priceInr: 30000, inStock: false, specs: '14" HD, 8GB RAM, 256GB SSD' },
  { slug: 'pine-16', name: 'Pine 16', priceInr: 48500, inStock: true, specs: '16" QHD, 32GB RAM, 1TB SSD' },
];

export function buildCatalogueApp(opts?: {
  pool?: Pool;
  sdk?: AavClient;
  items?: CatalogueItem[];
}) {
  const app = Fastify({ logger: false });
  const items = opts?.items ?? [...DEFAULT_ITEMS];
  const pool = opts?.pool;
  const sdk = opts?.sdk;

  app.addHook('onSend', async (_req, reply) => {
    reply.header('Cache-Control', 'no-store, max-age=0');
  });

  async function assessRequest(req: FastifyRequest, action: string): Promise<string | null> {
    if (!sdk) return null;
    const requestId = `req_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const captured = captureNodeRequest(req);
    try {
      const res = await sdk.submitAssessment({
        request_id: requestId,
        action,
        observed_at: new Date().toISOString(),
        ...captured,
      });
      return res.assessment_id;
    } catch {
      return null;
    }
  }

  // Create a fresh 15-minute run (DEM-01)
  app.post('/runs', async (req) => {
    const body = (req.body as { mode?: string } | undefined) ?? {};
    const runId = `run_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const expiresAt = new Date(Date.now() + 15 * 60_000);
    if (pool) {
      await pool.query(
        `INSERT INTO demo_runs (run_id, mode, expires_at) VALUES ($1, $2, $3)`,
        [runId, body.mode ?? 'demo', expiresAt.toISOString()]
      );
    }
    return { run_id: runId, url: `/r/${runId}`, expires_at: expiresAt.toISOString() };
  });

  // Listing page (no confirmation codes exposed, DEM-01)
  app.get<{ Params: { runId: string }; Querystring: { q?: string } }>('/r/:runId', async (req, reply) => {
    await assessRequest(req, 'catalogue.list');
    const q = (req.query?.q || '').toLowerCase();
    const filtered = q
      ? items.filter((i) => i.name.toLowerCase().includes(q) || i.specs.toLowerCase().includes(q))
      : items;

    const listHtml = filtered
      .map(
        (i) => `
      <li data-slug="${i.slug}">
        <a href="/r/${req.params.runId}/products/${i.slug}">${i.name}</a>
        — ₹${i.priceInr.toLocaleString('en-IN')}
        — <strong>${i.inStock ? 'Available' : 'Unavailable'}</strong>
      </li>`
      )
      .join('\n');

    reply.type('text/html').send(`<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Laptop Catalogue</title></head>
<body>
  <h1>Laptop Catalogue</h1>
  <form method="GET" action="/r/${req.params.runId}">
    <input type="text" name="q" aria-label="Search laptops" value="${q.replace(/"/g, '&quot;')}" placeholder="Search laptops..." />
    <button type="submit">Search</button>
  </form>
  <ul>${listHtml}</ul>
</body>
</html>`);
  });

  // Product detail page — issues unpredictable unique confirmation code (DEM-01, DEM-02)
  app.get<{ Params: { runId: string; slug: string } }>('/r/:runId/products/:slug', async (req, reply) => {
    const { runId, slug } = req.params;
    const item = items.find((i) => i.slug === slug);
    if (!item) {
      return reply.status(404).type('text/html').send('<h1>Product Not Found</h1>');
    }

    if (pool) {
      const runRes = await pool.query<{ expires_at: Date }>(
        `SELECT expires_at FROM demo_runs WHERE run_id = $1`,
        [runId]
      );
      if (runRes.rowCount === 0 || runRes.rows[0].expires_at.getTime() <= Date.now()) {
        return reply.status(410).type('text/html').send('<h1>Run Expired</h1>');
      }
    }

    const requestId = `req_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
    let assessmentId: string | null = null;
    if (sdk) {
      const captured = captureNodeRequest(req);
      try {
        const res = await sdk.submitAssessment({
          request_id: requestId,
          action: 'catalogue.read',
          observed_at: new Date().toISOString(),
          ...captured,
        });
        assessmentId = res.assessment_id;
      } catch {
        assessmentId = null;
      }
    }

    const confirmationCode = `CNF-${randomBytes(6).toString('hex').toUpperCase()}`;
    const codeHash = createHash('sha256').update(confirmationCode).digest('hex');

    if (pool) {
      await pool.query(
        `INSERT INTO demo_item_codes (code_hash, run_id, item_slug, price_inr, request_id, assessment_id)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [codeHash, runId, item.slug, item.priceInr, requestId, assessmentId]
      );
    }

    reply.type('text/html').send(`<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${item.name} — Laptop Catalogue</title></head>
<body>
  <a href="/r/${runId}">Back to catalogue</a>
  <h1>${item.name}</h1>
  <p>Price: ₹${item.priceInr.toLocaleString('en-IN')}</p>
  <p>Stock: ${item.inStock ? 'Available' : 'Unavailable'}</p>
  <p>Specs: ${item.specs}</p>
  <p>Confirmation Code: <code id="confirmation-code">${confirmationCode}</code></p>
</body>
</html>`);
  });

  // Fallback root route
  app.get('/', async (_req, reply) => {
    reply.type('text/html').send(`<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Demo Catalogue</title></head>
<body><h1>Demo Laptop Catalogue</h1><p>Start a fresh run via POST /runs to browse.</p></body></html>`);
  });

  return app;
}

if (process.env.NODE_ENV !== 'test') {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL || 'postgres://aav:aav_dev_password@localhost:5432/aav',
  });
  const verifierApiUrl =
    process.env.VERIFIER_API_URL || (process.env.VERCEL ? undefined : 'http://localhost:4000');
  const sdk = verifierApiUrl
    ? new AavClient({
        baseUrl: verifierApiUrl,
        apiKey: process.env.CATALOGUE_APP_KEY || 'demo-catalogue-submit-key-dev',
      })
    : undefined;
  if (!sdk) {
    console.error('VERIFIER_API_URL is unavailable; catalogue assessments will be skipped.');
  }
  const app = buildCatalogueApp({ pool, sdk });
  const port = Number(process.env.PORT || (process.env.VERCEL ? 3000 : 4100));
  app.listen({ port, host: '0.0.0.0' }).then(
    () => {
      console.log(`Demo Catalogue listening on port ${port}`);
    },
    (err) => {
      console.error('Demo Catalogue failed to start:', err);
      process.exit(1);
    }
  );
}
