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

## Vercel Deployment

The root `vercel.json` configures the catalogue and verifier API as container services and the worker as a daemon. Configure external PostgreSQL and Redis instances in Vercel and set `DATABASE_URL` and `REDIS_URL` for the services and daemon. Localhost database defaults only work with Docker Compose; they are not available in Vercel.

## Run Tests & Typecheck

```bash
npm install
npm run typecheck
npm test
```
