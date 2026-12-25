# AI Agent Operator Verification (AAV)

A monorepo implementing an **AI Agent Operator Verification** system: a standalone verification service, typed server SDK, operator trust registry, background maintenance worker, private investigation console, and a read-only demonstration catalogue with a cryptographically signed Python agent.

For full product requirements and design specifications, see [PRD/AI_Agent_Operator_Verification_PRD.md](PRD/AI_Agent_Operator_Verification_PRD.md).

---

## What Problem Does This Solve?

Modern web applications receive traffic from automated AI agents (cloud browsers, user-triggered fetchers, and autonomous assistants) alongside regular human users and traditional crawlers. Relying on self-reported `User-Agent` strings alone is trivial to spoof.

AAV provides **non-blocking, evidence-based verification** of incoming HTTP requests so applications can distinguish verified operator traffic from unverified claims or spoofed identities:

1. **Observe at the edge/app** without blocking or altering the application's existing access policy.
2. **Verify cryptographic proofs** (RFC 9421 HTTP Message Signatures & Web Bot Auth `Ed25519` signatures against operator key directories) and **corroborate network signals** (trusted IP ranges and DNS).
3. **Produce a deterministic assessment** with an explicit `identity.state` (`verified`, `corroborated`, `claimed`, `failed`, `unavailable`, `out_of_scope`, or `unknown`), `binding` state, `replay` state, and machine-readable reason codes.
4. **Surface findings & audit trails** for security and operations teams in a private investigation console.

---

## Architecture Overview

```mermaid
flowchart LR
    Agent["Demo Agent (Python)\nRFC 9421 + Ed25519"] -->|Signed HTTP GET| Catalogue["Demo Catalogue\n(Fastify + @aav/sdk)"]
    Catalogue -->|POST /v1/assessments| API["Verifier API\n(Fastify)"]
    API -->|Profiles, Assessments,\nFindings, Audit| PG[(PostgreSQL)]
    API -->|Nonces, Idempotency,\nRate Limits| Redis[(Redis)]
    Worker["Background Worker\n(@aav/worker)"] -->|Retention Purge &\nSource Freshness| PG
    Console["Investigation Console\n(apps/console/index.html)"] -->|GET /v1/assessments\nGET /v1/findings| API
```

### Core Verification Flow

1. **Request Capture (`@aav/sdk`)**: An application (such as `apps/demo-catalogue`) uses `captureNodeRequest()` to extract HTTP method, authority, target URI, headers, and source IP without mutating the request or blocking the user response.
2. **Assessment Submission (`AavClient`)**: The SDK submits the observation to `POST /v1/assessments` with an `Idempotency-Key` and Bearer token, enforcing a 4-second default deadline and bounded retries on transient `429`/`503`/transport errors.
3. **Signature & Network Engine (`apps/verifier-api`)**:
   - Matches the request against applicable **published** operator profiles in the registry (`org_demo`, public `OpenAI`, `Google-Agent`, and controlled demo profiles).
   - Evaluates **RFC 9421 + Web Bot Auth** signatures (`Signature-Input`, `Signature`, `Signature-Agent`), checking key resolution, allowed algorithms (`ed25519`), required covered components (`@method`, `@authority`, `@target-uri`, `signature-agent`), lifetime bounds (`max_lifetime_sec`), and single-use nonces backed by Redis.
   - Evaluates **IP range and DNS corroboration** against `trust_sources` and `trusted_proxies`.
4. **Deterministic Decision (`evaluateDecision`)**: Combines all check outcomes according to PRD priority rules (`out_of_scope` > `failed` > `unavailable` > `verified` > `corroborated` > `claimed` > `unknown`), persists the redacted assessment, and returns the verdict.
5. **Retention & Freshness (`apps/worker`)**: Periodically marks stale/expired trust sources and purges expired assessments (soft-delete on expiry, hard-delete after a 24-hour grace period) and expired audit logs.

---

## Repository Structure

### Packages

- **`packages/shared/` (`@aav/shared`)**
  - Shared TypeScript types (`IdentityState`, `BindingState`, `ReplayState`, `CheckOutcome`, `ProfileStatus`, `FindingStatus`, `Role`), priority constants (`IDENTITY_STATE_PRIORITY`), and `REASON_CODES`.
  - Strict Zod validation schemas (`AssessmentRequestSchema`) and payload limits (`MAX_BODY_BYTES`).
  - Redaction and sanitization helpers (`redactHeaders`, `sanitizeClaim`) to ensure sensitive headers and raw secrets are never stored or logged.

- **`packages/sdk/` (`@aav/sdk`)**
  - `AavClient`: Typed HTTP client for `/v1/assessments` with a default `4000ms` deadline, up to `2` retries on `429`/`503`/transport failures, and `Retry-After` support.
  - `captureNodeRequest`: Framework-agnostic Node.js request capture helper.
  - `buildIngressRefToken`: Mints short-lived (`<60s`), HMAC-SHA256-signed single-use ingress reference tokens for `ingress_ref` submission mode.

### Applications

- **`apps/verifier-api/` (`@aav/verifier-api`)**
  - Fastify REST API (`src/app.ts`, `src/index.ts`) with Bearer credential authentication, scoped RBAC (`submit`, `read`, `investigate`, `export`, `propose`, `approve`, `admin`), and Redis-backed per-application rate limiting.
  - **Database (`src/db/`)**: PostgreSQL schema migrations (`001_initial.sql`) and baseline seeding (`seed.ts`) creating `org_demo`, `app_catalogue`, route policies, trust sources, and baseline operator profiles (`OpenAI`, `Google-Agent`, `Catalogue Assistant`, `ExampleFetch`, `ExampleBrowse`).
  - **Verification Engine (`src/engine/`)**:
    - `signatures.ts`: RFC 9421 signature base construction and `Signature-Input` / `Signature` verification.
    - `network.ts`: IP prefix matching and DNS corroboration.
    - `capture.ts`: Request capture integrity and route policy matching.
    - `decision.ts`: Deterministic priority-ordered decision engine.
  - **Services (`src/services/`)**: Assessment persistence & 24h idempotency (`assessments.ts`), registry profile resolution (`registry.ts`), SSRF IP guard (`ssrf.ts`), and audit logging (`audit.ts`).

- **`apps/worker/` (`@aav/worker`)**
  - Standalone background loop (60-second tick) executing:
    - `updateSourceFreshness()`: Marks `trust_sources` as `stale` or `expired` when refresh or hard-expiry deadlines pass.
    - `runRetentionPurge()`: Soft-deletes expired assessments, hard-deletes records past the 24-hour grace window, and removes expired `audit_logs`.

- **`apps/demo-catalogue/` (`@aav/demo-catalogue`)**
  - Zero-JS, server-rendered HTML laptop catalogue designed as a controlled verification target.
  - `GET /` provides a zero-JS landing page with a **Start New Demo Run** button (`POST /start` → `303` redirect to `/r/:runId`).
  - `POST /runs` creates a 15-minute demo run (`/r/:runId`).
  - `GET /r/:runId` lists laptops with search filtering (`?q=`) and submits a `catalogue.list` assessment.
  - `GET /r/:runId/products/:slug` issues a unique `CNF-...` confirmation code (stored hashed in `demo_item_codes`) and submits a `catalogue.read` assessment.

- **`apps/demo-agent/`**
  - Python controlled agent (`agent.py`, containerized via `apps/demo-agent/Dockerfile`) that finds the 3 least-expensive in-stock laptops from a demo catalogue run.
  - Generates/loads an Ed25519 private key (`cryptography`) and signs every live HTTP `GET` request per RFC 9421 + Web Bot Auth (`@method`, `@authority`, `@target-uri`, `signature-agent`, 300s expiry, single-use `nonce`).

- **`apps/console/`**
  - Single-file private investigation console (`index.html`) that connects to the Verifier API (with CORS enabled for `http://localhost:4200`) featuring:
    - **Assessments** tab with summary KPIs, `request_id`/`state` filters, visual `checks[]` breakdown, CSV & redacted JSON export.
    - **Findings** tab with interactive status transitions (`open`, `investigating`, `resolved`, `dismissed`) via `POST /v1/findings/:id/transition`.
    - **Operator Profiles** tab listing applicable registry profiles from `GET /v1/profiles`.
    - Live `/readyz` API health indicator and `sessionStorage` credential persistence.

---

## Verifier API Endpoints

| Method | Path | Required Scope | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/healthz` | None | Liveness check (`{ "status": "ok" }`). |
| `GET` | `/readyz` | None | Readiness check verifying PostgreSQL and Redis connectivity. |
| `POST` | `/v1/assessments` | `submit` | Submit a request observation (requires `Idempotency-Key` header). |
| `GET` | `/v1/assessments/:id` | `read` | Retrieve a single non-expired assessment by ID. |
| `GET` | `/v1/assessments` | `investigate` | List recent assessments (supports `request_id`, `state`, and `limit` filters). |
| `GET` | `/v1/profiles` | `read` | List applicable operator profiles for the authenticated app/environment. |
| `GET` | `/v1/findings` | `investigate` | List findings for the authenticated app/environment. |
| `POST` | `/v1/findings/:id/transition` | `investigate` | Transition a finding's status (`status`, `actor`, `reason`) and record an audit log. |

---

## Quick Start (Docker Compose)

Run the entire stack (PostgreSQL, Redis, 2 Verifier API replicas behind Caddy, Background Worker, Demo Catalogue, and Investigation Console):

```bash
cp .env.example .env
docker compose up --build
```

Services:
- **Verifier API** (2 replicas behind Caddy): `http://localhost:4000`
- **Demo Laptop Catalogue**: `http://localhost:4100`
- **Private Investigation Console**: `http://localhost:4200`

Run the containerized Ed25519-signed Demo Agent against a fresh catalogue run (PowerShell):

```powershell
$run = Invoke-RestMethod -Method Post http://localhost:4100/runs -ContentType 'application/json' -Body '{}'
docker compose run --rm demo-agent "http://demo-catalogue:4100$($run.url)"
```

---

## Workspace Packages & Versioning

All workspace packages are versioned at `1.0.0` (latest release tag: `v1.0.1`):

| Package | Path | Description |
| :--- | :--- | :--- |
| `@aav/shared` | `packages/shared/` | PRD types, Zod schemas, reason codes, and redaction helpers |
| `@aav/sdk` | `packages/sdk/` | Typed server SDK (`AavClient`, `captureNodeRequest`, `buildIngressRefToken`) |
| `@aav/verifier-api` | `apps/verifier-api/` | Fastify verification API, DB migrations/seeds, signature & decision engine |
| `@aav/worker` | `apps/worker/` | Retention purge and trust-source freshness worker |
| `@aav/demo-catalogue` | `apps/demo-catalogue/` | Zero-JS laptop catalogue verification target |

---

## Local Development

### Prerequisites

- **Node.js** (v22+ recommended) & **npm**
- **PostgreSQL** (running locally or accessible via `DATABASE_URL`)
- **Redis** (running locally or accessible via `REDIS_URL`)
- **Python 3** with `cryptography>=44.0.0` (only required to run `apps/demo-agent`)

### 1. Configure Environment

Copy `.env.example` to `.env` and adjust connection strings or secrets as needed:

```bash
cp .env.example .env
```

Key environment variables:
- `DATABASE_URL` — PostgreSQL connection string (default: `postgres://aav:aav_dev_password@localhost:5432/aav`)
- `REDIS_URL` — Redis connection string (default: `redis://localhost:6379`)
- `PORT` — Verifier API port (default: `4000`)
- `CATALOGUE_PORT` — Demo Catalogue port (default: `4100`)
- `VERIFIER_API_URL` — URL used by the Demo Catalogue to reach the Verifier API (default: `http://localhost:4000`)
- `CATALOGUE_APP_KEY` — Dev Bearer token seeded for `app_catalogue` (default: `demo-catalogue-submit-key-dev`)
- `INGRESS_HMAC_SECRET` — HMAC secret for `ingress_ref` tokens

### 2. Install Dependencies & Build

```bash
npm install
npm run build
```

### 3. Run Services Locally

Start each service in its own terminal (after PostgreSQL and Redis are running):

```bash
# 1. Verifier API (runs migrations & baseline seed on startup, listens on :4000)
npm run start --workspace=@aav/verifier-api

# 2. Background Worker (retention purge & trust-source freshness)
npm run start --workspace=@aav/worker

# 3. Demo Catalogue (listens on :4100)
npm run start --workspace=@aav/demo-catalogue
```

To use the **Private Investigation Console**, serve `apps/console/` on port `4200` (matching the Verifier API's CORS origin `http://localhost:4200`):

```bash
npx serve apps/console -l 4200
```

To run the **Demo Agent** against a catalogue run:

```bash
pip install -r apps/demo-agent/requirements.txt
python apps/demo-agent/agent.py <catalogue_run_url>
```

---

## Testing & Typechecking

```bash
npm run typecheck
npm test
```

Tests are powered by Vitest (`vitest.config.ts`) and cover the decision engine, RFC 9421 signature parsing/base construction, DNS corroboration, header redaction, claim sanitization, and SSRF IP blocking (`apps/verifier-api/test/decision_and_engine.test.ts`).
