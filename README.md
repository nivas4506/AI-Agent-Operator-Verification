# AI Agent Operator Verification

A standalone verification service, server SDK, trust registry, private investigation console, and read-only demonstration catalogue implementing [AI_Agent_Operator_Verification_PRD.md](Project_Assignment_–_AI_Agent_Operator_Verification_System___Deliverables_and_Technical_Evaluation/AI_Agent_Operator_Verification_PRD.md).

## Repository Structure

- `packages/shared/` — Shared PRD types, strict Zod schemas (`OBS-01..05`), reason codes, and redaction helpers (`SEC-04`).
- `packages/sdk/` — `@aav/sdk` typed server SDK (`AavClient` with 4s deadline & retries), framework request capture (`UX-01`, `UX-02`), and At-Ingress token builder (`OBS-04`).
- `apps/verifier-api/` — Fastify REST API (`/v1/assessments`, `/v1/profiles`, `/v1/findings`), PostgreSQL migrations & seeds, RFC 9421 + Web Bot Auth signature engine (`SIG-01..07`), IP/DNS corroboration (`NET-01..06`), atomic Redis nonce & 24h idempotency (`BND-04`, `API-01`), and deterministic decision/conflict engine (`DEC-01..06`).
- `apps/worker/` — Background retention purge (`SEC-06`) and trust-source freshness updater (`NET-05`).
- `apps/demo-catalogue/` — Zero-JS read-only laptop catalogue (`UX-07`, `DEM-01..05`).
- `apps/demo-agent/` — Python 3.14 controlled agent with external Ed25519 signing (`D02`, `D06`).
- `apps/console/` — Private investigation & findings console (`UX-03..06`).

## Quick Start (Docker Compose)

```bash
cp .env.example .env
docker compose up --build
```

Services:
- Verifier API (2 replicas behind Caddy): `http://localhost:4000`
- Demo Laptop Catalogue: `http://localhost:4100`
- Private Investigation Console: `http://localhost:4200`

## Live Demo: Vercel Console + VPS Backend

The console is a static HTML app and can be deployed separately from the API:

1. Deploy the repository to Vercel with the project root set to `apps/console`. Select the `Other` framework preset and leave the build command empty; Vercel can serve the static `index.html` directly.
2. Point an API DNS name (for example, `api.example.com`) at the VPS. Configure a TLS reverse proxy to forward that hostname to `http://127.0.0.1:4000`; for host-installed Caddy, the site block can be:

   ```caddy
   api.example.com {
       reverse_proxy 127.0.0.1:4000
   }
   ```

3. On the VPS, copy `.env.example` to `.env`. Before starting the backend, set strong, unique values for `POSTGRES_PASSWORD`, `INGRESS_HMAC_SECRET`, `CATALOGUE_APP_KEY`, and `CONSOLE_APP_KEY`. Use a URL-safe password for `POSTGRES_PASSWORD`, since Compose uses it in `DATABASE_URL`.
4. Set `CONSOLE_ORIGINS` to the exact Vercel production origin, without a trailing slash (for example, `https://your-project.vercel.app`). Add any custom domain as another comma-separated exact origin if needed, then start the services with `docker compose up --build -d`.
5. Open the Vercel URL, enter the HTTPS API URL and the `CONSOLE_APP_KEY` value, then select **Refresh**. The console token is seeded as a separate read/investigate credential; it does not have assessment submission or admin scopes.
6. To populate the live dashboard, create a demo run with `curl -X POST http://<VPS-IP>:4100/runs -H 'Content-Type: application/json' -d '{"mode":"demo"}'`, then open the returned `/r/<run_id>` URL and browse the catalogue. Those requests create assessments visible after refreshing the console.

PostgreSQL and Redis are bound to localhost on the VPS, as are the Compose API and console ports. Keep them that way; expose the API only through the HTTPS reverse proxy. The `.env.example` values are for development—replace them before deploying, and do not share the investigator token publicly.

## Run Tests & Typecheck

```bash
npm install
npm run typecheck
npm test
```
