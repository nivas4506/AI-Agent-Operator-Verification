# Architecture & Implementation Plan: AI Agent Operator Verification

This plan translates [AI_Agent_Operator_Verification_PRD.md](file:///c:/Users/B.V.S.Nivas/Documents/Internship/Project_Assignment_%E2%80%93_AI_Agent_Operator_Verification_System___Deliverables_and_Technical_Evaluation/AI_Agent_Operator_Verification_PRD.md) into a buildable system architecture, tech stack, and phased execution roadmap.

---

## 1. System Architecture & Trust Boundaries

```mermaid
flowchart LR
    Agent["AI Agent / Browser"] -->|"HTTP Request"| Ingress["Trusted Ingress / Caddy"]
    Ingress -->|"Direct or At-Ingress Ref (<60s)"| App["Website / Demo Catalogue + SDK"]
    App -->|"POST /v1/assessments (Idempotency-Key)"| API["Verifier API (2 Replicas)"]
    API -->|"Atomic Nonce & Idempotency"| Redis["Redis"]
    API -->|"Redacted Assessments, Registry, Findings, Audit"| PG["PostgreSQL"]
    Worker["Refresh & Retention Worker"] -->|"SSRF-Guarded HTTPS Fetch (1 MiB / 1s)"| Sources["Key Directories & IP Feeds"]
    Worker --> Redis
    Worker --> PG
    Analyst["Security Analyst / Maintainer"] -->|"RBAC Authenticated"| Console["Private Investigation Console"]
    Console --> API
```

### Key Architectural Boundaries
1. **Ingress vs. Verifier**: Raw targets, client IPs, cookies, tokens, signatures, and request bodies are evaluated and **dropped before storage** (`SEC-04`). Only redacted checks, source revisions, scope, and opaque comparison references are persisted.
2. **Two Mutually Exclusive Submission Paths (`OBS-01`–`OBS-05`)**:
   - **Direct**: App middleware captures original method, scheme, authority, target, ordered headers, and trusted `source.ip` and submits to `POST /v1/assessments`.
   - **At-Ingress**: Local verifier validates signatures/digests before proxy rewriting and issues a mutually authenticated, single-use reference (`<60s` TTL).
3. **Dual-Control Trust Store (`REG-03`, `SEC-01`)**: Maintainers propose profile/origin changes; a second reviewer approves. Draft/pending/suspended/retired states are enforced at commit time across all replicas.
4. **Independent Verification (`SIG-01`–`SIG-07`, `R15`)**: The verifier implements its own RFC 9421 + Web Bot Auth (`draft-ietf-webbotauth-httpsig-protocol-01`) parser/verifier, cross-checked against independent test vectors (e.g., `@cloudflare/web-bot-auth` in the test harness).

---

## 2. Recommended Tech Stack

Tailored to the workspace environment (Docker, Node.js v26, Python 3.14) and `NFR-01` (`100 req/s`, `p95 ≤ 100 ms`, `p99 ≤ 250 ms` across 2 replicas):

| Component                   | Technology                         | Rationale                                                                                                                        |
| --------------------------- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| **Verifier API & Worker**   | **TypeScript / Node.js (Fastify)** | High throughput, low latency, strict JSON Schema / OpenAPI validation, shared types with SDK.                                    |
| **Database**                | **PostgreSQL 16**                  | Multi-tenant isolation (`org`/`app`/`env`), transactional assessment + finding commits, immutable audit log.                     |
| **Cache & Nonce Store**     | **Redis 7**                        | Atomic single-use nonce reservation (`BND-04`), 24h idempotency (`API-01`), per-app rate limits (`NFR-06`), key/IP caching.      |
| **Server SDK & Middleware** | **TypeScript (`@aav/sdk`)**        | Typed client, 4s deadline, ≤2 retries with `Retry-After`, Express/Fastify middleware (`UX-01`, `UX-02`).                         |
| **Private Console**         | **React + Vite (TypeScript)**      | Live event stream (≤5s), check/binding inspector, snapshot-consistent filters/exports, findings & approval UI (`UX-03`–`UX-06`). |
| **Demo Catalogue**          | **Node.js / Fastify + SSR HTML**   | Zero-JS-required read-only laptop catalogue (`UX-07`, `DEM-01`–`DEM-05`), separate from console & verifier secrets.              |
| **Model-Driven Agent**      | **Python 3.14**                    | Uses an LLM tool loop + external Ed25519 private key to sign live requests for `D02` and `D06`.                                  |
| **Deployment**              | **Docker Compose + Caddy**         | Single-command startup (`docker compose up`), 2 API replicas, automated migrations, local/public HTTPS termination.              |

---

## 3. Phased Implementation Plan

### Phase 1: Repository, Infrastructure & Core Contracts
- Initialize monorepo structure (`apps/verifier-api`, `apps/worker`, `apps/console`, `apps/demo-catalogue`, `apps/demo-agent`, `packages/sdk`, `packages/shared`).
- Set up `docker-compose.yml` (PostgreSQL, Redis, 2x Verifier API, Worker, Console, Demo Catalogue, Caddy).
- Define the PostgreSQL schema & migrations (tenants/apps/envs, credentials, operators/products/profiles/revisions, assessments, checks, 5-min UTC grouped findings, audit log, demo runs).
- Publish the machine-readable OpenAPI 3.1 contract (`POST /v1/assessments`, `GET /v1/assessments/{id}`, `GET /v1/assessments`, `GET /v1/profiles`, `GET /v1/findings`, management routes).

### Phase 2: Setup, Registry & Trust Administration (`SET`, `REG`, `SEC`)
- Implement multi-tenant app onboarding, route policies, and server-only scoped credentials with rotation, overlap, and immediate revocation (`SET-01`, `SET-02`).
- Implement clock/health probes (`≤2s` skew check, `SET-03`, `SET-06`) and origin ownership challenge verification (`SET-04`).
- Build versioned registry with draft/pending/published/suspended/retired states, dual-control approval workflow (no self-approval), and atomic publish/rollback (`REG-01`–`REG-07`).
- Build SSRF-hardened background refresh worker (`1 MiB` / `1s` limits, no redirects, private/link-local IP blocking) for HTTPS key directories and IP feeds (`SEC-02`, `NET-05`, `SIG-05`).
- Seed the 3 required profiles: **ChatGPT Cloud Browser (OpenAI)**, **Google-Agent (Google)**, and **Registered Custom Agent** (plus `ExampleFetch` / `ExampleBrowse` test fixtures).

### Phase 3: Verification Engine & Decision Contract (`CAP`, `NET`, `SIG`, `BND`, `DEC`)
- **Capture (`CAP`)**: Preserve original method, scheme, authority, target, ordered headers, trusted proxy chains, and capture-loss indicators; UA-independent signature parsing.
- **Network (`NET`)**: IPv4/IPv6 CIDR matching, DNS reverse+forward verification, required vs. advisory & exhaustive flags, alternative/joint method groups, and hard expiry.
- **Signatures (`SIG`)**: RFC 9421 + Web Bot Auth verification, reviewed HTTPS directory binding, Ed25519/allowlisted algorithms, creation/expiry/skew checks, single-flight key refresh, and cross-replica revocation.
- **Binding & Replay (`BND`)**: Route critical-field evaluation (`complete` vs. `limited`), RFC 9530 `Content-Digest` comparison, and atomic Redis single-use nonce reservation (`PROOF_REPLAY`).
- **Decision & Conflicts (`DEC`)**: Strict 8-state priority table (`out_of_scope` → `failed` → `unavailable` → `claimed/unknown` → `verified` → `corroborated` → `claimed` → `unknown`), deterministic reason tie-breaking, and 5-minute UTC finding grouping for exclusive contradictions.

### Phase 4: Assessment API, SDK & Middleware (`API`, `OBS`, `RES`, `UX-01`, `UX-02`)
- Implement `POST /v1/assessments` with 24h `Idempotency-Key` fingerprinting, `409` conflict detection, transactional commit, and `400/401/403/404/413/429/503` error contracts.
- Support both Direct and At-Ingress (`<60s` single-use reference) submission envelopes, rejecting mixed envelopes.
- Build `@aav/sdk` (typed client, 4s deadline, ≤2 retries, `Retry-After`) and framework middleware for a primary and second minimal test app.

### Phase 5: Private Console, Demo Catalogue & Agent (`UX-03`–`UX-07`, `DEM`)
- Build the **Private Console**: live event stream (`≤5s`), detail view (checks, binding, replay, limitations, versions), snapshot-consistent filters & redacted exports, profile health/approvals, and findings case management.
- Build the **Read-Only Demo Catalogue**: 5 laptops (`Juniper 13`, `Cedar 14`, `Birch 15`, `Hazel 14` unavailable, `Pine 16`), 15-minute run expiry, unique per-response confirmation codes (`DEM-01`–`DEM-05`), and zero client-side secrets.
- Build the **Python Model-Driven Agent**: executes the catalogue task via tools and signs each live HTTP request with an external Ed25519 key (`D02`, `D06`).

### Phase 6: Security, Load Testing & Acceptance (`SEC`, `NFR`, `T01`–`T31`, `D01`–`D06`)
- Implement data retention/purge jobs (30d assessments, 90d audit) and backup-restore safety checks (`SEC-06`, `SEC-07`), plus seeded-secret redaction verification (`SEC-04`).
- Run the automated deterministic test suite (`T01`–`T31`) and the 2-replica load test (`100 req/s` for 15 min = `90,000` calls, `p95 ≤ 100 ms`, `p99 ≤ 250 ms`, `<90` failures, `NFR-01`–`NFR-06`).
- Execute and record live demonstrations `D01`–`D06` (including `D03` ChatGPT Cloud Browser and `D04` Google-Agent) and compile the requirement-by-requirement acceptance matrix.

---

## Open Questions Before Starting Phase 1
1. **Language preference**: Confirm if **TypeScript (Fastify)** for the Verifier API/SDK + **Python** for the demo agent works for you, or if you prefer another backend language.
2. **Demo LLM provider**: Which LLM API/model do you want the Phase 5 controlled agent (`D02`, `D06`) to use?
