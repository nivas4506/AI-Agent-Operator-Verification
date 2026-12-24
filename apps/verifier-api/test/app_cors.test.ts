import { afterEach, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import type { Redis } from 'ioredis';
import { buildApp } from '../src/app.js';

describe('console CORS', () => {
  const previousOrigins = process.env.CONSOLE_ORIGINS;

  afterEach(() => {
    if (previousOrigins === undefined) {
      delete process.env.CONSOLE_ORIGINS;
    } else {
      process.env.CONSOLE_ORIGINS = previousOrigins;
    }
  });

  it('allows configured origins and rejects unconfigured origins', async () => {
    process.env.CONSOLE_ORIGINS = 'https://console.example.com, https://demo.example.com';
    const app = buildApp({} as Pool, {} as Redis);

    try {
      const allowed = await app.inject({
        method: 'OPTIONS',
        url: '/v1/assessments',
        headers: {
          origin: 'https://console.example.com',
          'access-control-request-method': 'GET',
        },
      });
      expect(allowed.statusCode).toBe(204);
      expect(allowed.headers['access-control-allow-origin']).toBe('https://console.example.com');
      expect(allowed.headers.vary).toBe('Origin');

      const denied = await app.inject({
        method: 'OPTIONS',
        url: '/v1/assessments',
        headers: {
          origin: 'https://attacker.example',
          'access-control-request-method': 'GET',
        },
      });
      expect(denied.statusCode).toBe(404);
      expect(denied.headers['access-control-allow-origin']).toBeUndefined();
    } finally {
      await app.close();
    }
  });
});
