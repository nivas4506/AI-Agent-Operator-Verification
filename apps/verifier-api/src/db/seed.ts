import { createHash } from 'node:crypto';
import type { Pool } from 'pg';

export function hashSecret(secret: string): string {
  return createHash('sha256').update(secret).digest('hex');
}

/**
 * Seeds the baseline organization, demo catalogue app, route policies,
 * the 3 required operator profiles (OpenAI, Google-Agent, Custom Controlled Agent),
 * and the controlled ExampleFetch / ExampleBrowse fixtures.
 */
export async function seedDatabase(pool: Pool): Promise<void> {
  // 1. Organization & Demo Catalogue Application
  await pool.query(
    `INSERT INTO organizations (id, name) VALUES ('org_demo', 'Demo Organization')
     ON CONFLICT (id) DO NOTHING`
  );

  await pool.query(
    `INSERT INTO applications (id, org_id, name, environment, allowed_origins, trusted_proxies)
     VALUES (
       'app_catalogue',
       'org_demo',
       'catalogue',
       'test',
       '["https://shop.example", "http://localhost:4100"]',
       '["127.0.0.1", "::1"]'
     )
     ON CONFLICT (id) DO NOTHING`
  );

  await pool.query(
    `INSERT INTO route_policies (id, app_id, route_pattern, action, resource_class, critical_fields, requires_body_digest, policy_version)
     VALUES
       ('rp_cat_list', 'app_catalogue', 'GET /', 'catalogue.list', 'catalogue', '["@method","@authority","@target-uri"]', FALSE, 'read.1'),
       ('rp_cat_read', 'app_catalogue', 'GET /products/*', 'catalogue.read', 'product', '["@method","@authority","@target-uri"]', FALSE, 'read.1'),
       ('rp_cat_search', 'app_catalogue', 'GET /search', 'catalogue.search', 'catalogue', '["@method","@authority","@target-uri"]', FALSE, 'read.1')
     ON CONFLICT (id) DO NOTHING`
  );

  const devKey = process.env.CATALOGUE_APP_KEY || 'demo-catalogue-submit-key-dev';
  await pool.query(
    `INSERT INTO app_credentials (id, org_id, app_id, key_hash, key_prefix, scopes, status)
     VALUES (
       'cred_cat_dev',
       'org_demo',
       'app_catalogue',
       $1,
       'demo-cat',
       '["submit","read","investigate","export","propose","approve","admin"]',
       'active'
     )
     ON CONFLICT (id) DO NOTHING`,
    [hashSecret(devKey)]
  );

  const consoleKey = process.env.CONSOLE_APP_KEY || 'demo-console-investigator-key-dev';
  await pool.query(
    `INSERT INTO app_credentials (id, org_id, app_id, key_hash, key_prefix, scopes, status)
     VALUES (
       'cred_console_investigator',
       'org_demo',
       'app_catalogue',
       $1,
       'console-demo',
       '["read","investigate"]',
       'active'
     )
     ON CONFLICT (id) DO NOTHING`,
    [hashSecret(consoleKey)]
  );

  // 2. Public Operators & Products (OpenAI, Google)
  await pool.query(
    `INSERT INTO operators (id, org_id, slug, display_name, is_public) VALUES
       ('op_openai', NULL, 'openai', 'OpenAI', TRUE),
       ('op_google', NULL, 'google', 'Google', TRUE),
       ('op_custom_demo', 'org_demo', 'custom_demo_ops', 'Controlled Demo Operator', FALSE),
       ('op_example_ops', 'org_demo', 'example_ops', 'Example Ops', FALSE)
     ON CONFLICT (id) DO NOTHING`
  );

  await pool.query(
    `INSERT INTO products (id, operator_id, slug, display_name) VALUES
       ('prod_chatgpt_browser', 'op_openai', 'chatgpt-cloud-browser', 'ChatGPT Cloud Browser'),
       ('prod_google_agent', 'op_google', 'google-agent', 'Google-Agent'),
       ('prod_custom_assistant', 'op_custom_demo', 'catalogue-assistant', 'Catalogue Assistant'),
       ('prod_example_fetch', 'op_example_ops', 'example-fetch', 'ExampleFetch'),
       ('prod_example_browse', 'op_example_ops', 'example-browse', 'ExampleBrowse')
     ON CONFLICT (id) DO NOTHING`
  );

  // 3. Trust Sources
  await pool.query(
    `INSERT INTO trust_sources (id, source_name, kind, origin_url, refresh_interval_sec, hard_expiry_sec, current_revision, status, last_refreshed_at, expires_at) VALUES
       ('src_openai_dir', 'openai_directory', 'https_directory', 'https://chatgpt.com/.well-known/http-message-signatures-directory', 3600, 21600, '1', 'healthy', NOW(), NOW() + INTERVAL '6 hours'),
       ('src_google_dir', 'google_agent_directory', 'https_directory', 'https://agent.bot.goog/.well-known/http-message-signatures-directory', 3600, 21600, '1', 'healthy', NOW(), NOW() + INTERVAL '6 hours'),
       ('src_google_ips', 'google_agent_ips', 'ip_ranges', 'https://developers.google.com/static/crawling/ipranges/user-triggered-agents.json', 3600, 21600, '1', 'healthy', NOW(), NOW() + INTERVAL '6 hours'),
       ('src_demo_list', 'demo_list', 'ip_ranges', 'https://demo.example/ip-ranges.json', 3600, 21600, '3', 'healthy', NOW(), NOW() + INTERVAL '6 hours')
     ON CONFLICT (id) DO NOTHING`
  );

  // Update demo_list payload for page 16 fixture
  await pool.query(
    `UPDATE trust_sources SET payload = '{"prefixes":[{"ipv4Prefix":"192.0.2.0/28"}]}' WHERE id = 'src_demo_list'`
  );

  // 4. Profiles & Approved Revisions
  const profiles = [
    {
      id: 'prof_openai_browser',
      orgId: null,
      appId: null,
      env: null,
      opId: 'op_openai',
      prodId: 'prod_chatgpt_browser',
      mode: 'cloud_browser',
      owner: 'registry_maintainer',
      config: {
        token_rules: [{ header: 'signature-agent', pattern: '"https://chatgpt.com"', match_type: 'quoted_signer' }],
        signer_ids: ['"https://chatgpt.com"', 'https://chatgpt.com'],
        directory_source: 'openai_directory',
        allow_network_only: false,
        signature_required: false,
        signature_formats: ['web-bot-auth-dict', 'legacy'],
        allowed_algorithms: ['ed25519'],
        required_components: ['@authority', 'signature-agent'],
        max_lifetime_sec: 300,
        require_single_use_nonce: false,
      },
      citations: ['https://developers.openai.com/commerce/agent-access'],
    },
    {
      id: 'prof_google_agent',
      orgId: null,
      appId: null,
      env: null,
      opId: 'op_google',
      prodId: 'prod_google_agent',
      mode: 'user_triggered_agent',
      owner: 'registry_maintainer',
      config: {
        token_rules: [{ header: 'user-agent', pattern: 'Google-Agent', match_type: 'exact_product' }],
        signer_ids: ['https://agent.bot.goog', '"https://agent.bot.goog"'],
        directory_source: 'google_agent_directory',
        ip_source: 'google_agent_ips',
        ip_role: 'required',
        ip_exhaustive: true,
        allow_network_only: true,
        signature_required: false,
        signature_formats: ['web-bot-auth-g'],
        allowed_algorithms: ['ed25519'],
        required_components: ['@authority', 'signature-agent'],
        max_lifetime_sec: 300,
        require_single_use_nonce: false,
      },
      citations: [
        'https://developers.google.com/crawling/docs/crawlers-fetchers/allow-google-agent',
        'https://developers.google.com/crawling/docs/crawlers-fetchers/web-bot-auth',
      ],
    },
    {
      id: 'prof_custom_agent',
      orgId: 'org_demo',
      appId: 'app_catalogue',
      env: 'test',
      opId: 'op_custom_demo',
      prodId: 'prod_custom_assistant',
      mode: 'controlled_agent',
      owner: 'demo_maintainer',
      config: {
        token_rules: [{ header: 'user-agent', pattern: 'CatalogueAssistant', match_type: 'exact_product' }],
        signer_ids: ['https://agent-demo.example/.well-known/http-message-signatures-directory'],
        directory_source: 'custom_demo_directory',
        allow_network_only: false,
        signature_required: true,
        signature_formats: ['web-bot-auth-dict'],
        allowed_algorithms: ['ed25519'],
        required_components: ['@method', '@target-uri', 'signature-agent'],
        max_lifetime_sec: 300,
        require_single_use_nonce: true,
      },
      citations: ['internal://controlled-demo-profile'],
    },
    {
      id: 'prof_example_fetch',
      orgId: 'org_demo',
      appId: 'app_catalogue',
      env: 'test',
      opId: 'op_example_ops',
      prodId: 'prod_example_fetch',
      mode: 'network_fetch',
      owner: 'demo_maintainer',
      config: {
        token_rules: [{ header: 'user-agent', pattern: 'ExampleFetch', match_type: 'exact_product' }],
        ip_source: 'demo_list',
        ip_role: 'advisory',
        ip_exhaustive: false,
        allow_network_only: true,
        signature_required: false,
      },
      citations: ['internal://prd-page-16-fixture'],
    },
  ];

  for (const p of profiles) {
    await pool.query(
      `INSERT INTO profiles (id, org_id, app_id, environment, operator_id, product_id, execution_mode, status, active_revision, owner)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'published', 1, $8)
       ON CONFLICT (id) DO NOTHING`,
      [p.id, p.orgId, p.appId, p.env, p.opId, p.prodId, p.mode, p.owner]
    );

    await pool.query(
      `INSERT INTO profile_revisions (id, profile_id, revision, status, config, citations, proposed_by, reviewed_by, reviewed_at, review_reason)
       VALUES ($1, $2, 1, 'approved', $3, $4, 'seed_maintainer', 'seed_reviewer', NOW(), 'Initial PRD seed')
       ON CONFLICT (profile_id, revision) DO NOTHING`,
      [`rev_${p.id}_1`, p.id, JSON.stringify(p.config), JSON.stringify(p.citations)]
    );
  }
}
