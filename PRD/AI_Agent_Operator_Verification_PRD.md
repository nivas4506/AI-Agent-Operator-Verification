# AI Agent Operator Verification

**Product requirements document · Websites and APIs**

A standalone service that assesses the operator behind an incoming agent request and explains exactly what the website can rely on.

### Problem statement

A website receives a request claiming to come from an AI agent. A name can be copied. A shared network can serve several products. Even a valid signature may cover the destination alone.

How can the site tell whether the claimed operator signed this request? Which parts of the request does the evidence cover, and when should the site report a conflict or an inconclusive check?

> **Product outcome**
>
> A developer adds a server SDK to a website. Each completed assessment returns an ID, the supported identity, the scope of the proof and a reason. An analyst can inspect the same evidence later. The website retains control of access.

### Who uses it

| User | Job to complete | Evidence of success |
| --- | --- | --- |
| Application developer | Connect a route to the verifier and handle an inconclusive result. | A second website can integrate the SDK without modifying the verifier. |
| Security analyst | Investigate a disputed agent claim and explain the result. | The dashboard identifies the deciding check, limitations and any contradiction. |
| Registry maintainer | Update a provider profile as its keys or infrastructure change. | A reviewed change takes effect without altering historical decisions. |

### How to use this document

- [Workflow, decision rules and supported providers](#from-a-website-request-to-an-assessment) · PDF pages 2–4
- [Onboarding, verification, evidence and conflicting claims](#connect-a-site-and-register-an-operator) · PDF pages 5–12
- [API, SDK, dashboard, security and operating targets](#assessment-api-and-retry-behavior) · PDF pages 13–20
- [Test cases and expected results](#verification-and-decision-tests) · PDF pages 21–24
- [Live demonstrations, sign-off and requirement coverage](#run-a-real-task-on-the-sample-site) · PDF pages 25–29
- [Standards, provider guidance and competitor examples](#standards-and-provider-documentation) · PDF pages 30–31

Use the numbered requirements and their acceptance criteria together. Targets and examples define what to test. They do not report measured performance or completed demonstrations.

## From a website request to an assessment

*Product design · PDF page 2*

The verifier returns evidence. The website applies its own access policy.

```mermaid
flowchart TD
    A[Website or API] --> B[Server SDK]
    B --> C[Signature verification]
    B --> D[Network corroboration]
    C --> E[Assessment service]
    D --> E
    E --> F[Application response]
    E --> G[Private investigation view]
```

Trusted ingress preserves original evidence. The SDK maps each action to one observation. The checks evaluate the signer, key, scope, time, reuse, approved ranges and applicable DNS. The assessment service resolves conflicts and stores a redacted decision. The API and investigation view share its ID.

### What each request must answer

| Question | Required answer |
| --- | --- |
| What identity was presented? | Show the declared name and its source. Separate the operator, product and execution mode. |
| What can the service establish? | Report the strongest identity state justified by independent evidence. |
| Which action was protected? | List signed fields, critical omissions and replay limits. |
| Does the evidence conflict? | Explain any contradiction and show findings separately. |
| Can someone reproduce the decision? | Retain the assessment ID, time, rule and source versions, reasons and redacted checks. |

### Boundaries

An operator controls signing keys or infrastructure. A product is a named service. An instance is one execution. Evidence for an operator cannot identify a particular product or instance by itself.

Include website and API requests without JavaScript. Exclude behavioral detection, control handoffs, human authentication, customer authorization, fraud scoring, enforcement and general crawler analytics.

> **A useful distinction**
>
> A service can verify who signed for a host while the requested page and the person directing the agent remain unknown. Display each answer separately.

## How to decide an identity state

*Decision contract · PDF page 3*

Resolve the candidate and applicable profile first. Evaluate every check independently. Apply the first matching row below. Preserve each check even if another determines the result.

| Order | State | When it applies |
| --- | --- | --- |
| 1 | **out_of_scope** | Only an excluded autonomous crawler role matches. There is no eligible agent claim or proof to evaluate. Omit it from agent counts. |
| 2 | **failed** | A required rule conclusively fails, a supported proof for this claim is invalid, or definitive evidence contradicts it. A weaker match cannot restore a positive result. |
| 3 | **unavailable** | A required check cannot finish because a dependency or trusted input is unavailable. A missing optional check alone does not qualify. |
| 4 | **claimed** or **unknown** | A new key remains unresolved after a successful refresh, the applicable format is unsupported or equally supported candidates remain. Return claimed with a declaration, otherwise unknown. No network fallback. |
| 5 | **verified** | An accepted signature, an approved operator mapping and all mandatory checks pass. Limit the identity to the signer’s established scope. |
| 6 | **corroborated** | A current approved network rule supports the declaration and the profile allows a network-only outcome. There is no failing or unresolved applicable signature. |
| 7 | **claimed** | An agent name or signer identity was declared, but no stronger evidence applies. An optional signature may be absent. |
| 8 | **unknown** | No eligible claim or proof identifies an operator. A generic browser alone says nothing about whether a human is present. |

### Resolve competing claims first

Evaluate claims independently. A trusted signer can resolve an ambiguous alias. Ignore unrelated extra proof for this decision. Once an applicable signature appears, its validation is mandatory even if signing was optional. A prohibited algorithm fails a supported format.

If an exclusive claim to A has only an incompatible valid signer B, fail A and retain B’s check. Accept an intermediary only under a reviewed operator and route mapping. Conclusive failures outrank outages. For ties use page 15.

> **Identity, coverage and intent**
>
> Verified means the operator signed the listed components. It cannot prove the identity of the human, authorization for an action or the origin of unsigned fields. Report replay limits even on a successful signature. [R1](https://www.rfc-editor.org/rfc/rfc9421.html) [R2](https://datatracker.ietf.org/doc/html/draft-ietf-webbotauth-httpsig-protocol-01)

A claim can be a recognized signer identifier even when the browser name is generic. An untrusted identifier supplies no positive evidence. Do not infer a human when there is no agent proof.

## Three required operator profiles

*Provider coverage · PDF page 4*

Select rules by operator and execution mode. Provider instructions define the available signals. The outcomes below are the service’s policy for this scope.

### ChatGPT Cloud Browser   /   OpenAI

Inspect signatures even without an agent name. Accept the documented quoted Signature-Agent value "https://chatgpt.com" in this profile. Check its association with the correct label, signed components, approved key, algorithm and validity period. Pin the compatibility format separately. [R4](https://developers.openai.com/commerce/agent-access)

A valid signature meeting the profile verifies OpenAI. A name alone remains claimed. With no eligible declaration or proof, return unknown. Never reuse a crawler or fetcher network list. An unsigned visit is possible even during a genuine browsing task.

### Google-Agent   /   Google

Require the Google-Agent product token and a trusted client IP in the current dedicated list. Where the experimental signature is present, require the matching g label and Signature-Agent value g="https://agent.bot.goog". [R6](https://developers.google.com/crawling/docs/crawlers-fetchers/allow-google-agent) [R7](https://developers.google.com/crawling/docs/crawlers-fetchers/web-bot-auth) [R8](https://developers.google.com/static/crawling/ipranges/user-triggered-agents.json)

Token plus network match gives corroborated. With matching valid proof, return verified. A definitive miss on the required current list fails. Expiry without replacement yields unavailable. A supported Google-Agent proof missing its required token on an intact capture fails. Known capture loss yields unavailable.

### Registered custom agent   /   controlled operator

Register a model-driven catalogue assistant under an independent test operator. Require an approved directory, a signature with a 300-second maximum lifetime and a fresh nonce per request. Hold the private key outside the verifier.

For the demonstration require a signed method and full target for complete binding. Verify the operator under its registered rules. An intact request with a missing required signature fails. Use separate optional or reusable test profiles for comparison.

> **Protocol compatibility**
>
> Pin signer, key URL, syntax, algorithms, required fields, time limits and network rules. For a verified signature require a signed destination and signer identifier. Report public replay protection as limited unless single use is enforced. A reusable proof cannot establish who sent this copy of a request.

For OpenAI and Google map the exact signer above to its documented HTTPS directory at /.well-known/http-message-signatures-directory. For the custom draft profile, use the approved full directory URL as the signer. Never issue test signatures as a public operator. [R2](https://datatracker.ietf.org/doc/html/draft-ietf-webbotauth-httpsig-protocol-01) [R4](https://developers.openai.com/commerce/agent-access) [R7](https://developers.google.com/crawling/docs/crawlers-fetchers/web-bot-auth)

## Connect a site and register an operator

*Functional requirements · PDF page 5*

The first successful integration should use a real route, a scoped credential and an observable result. An operator cannot register itself by sending a header.

| ID | Required behavior | Acceptance criteria |
| --- | --- | --- |
| SET-01 | Create an application in an organization and environment. Bind allowed public origins, trusted ingress, route patterns and a data retention policy. | Configure a catalogue and a second app. Each submits a valid observation from its own origin. Reject an unregistered host or a conflicting route. One app cannot select the other’s policy. |
| SET-02 | Issue server-only credentials with separate submission and read scopes. Show the secret once. Support rotation, overlap and immediate revocation. | The SDK works with a replacement secret. Retired credentials fail on the next call, including a retry. No secret appears in the site bundle or logs. |
| SET-03 | Test credentials, route, original host, signed fields, trusted proxies and clock. For the reference setup require a synchronized clock within two seconds of a trusted time source. | A probe identifies field loss and remediation. An unsynchronized clock or greater offset blocks time-dependent positives. A probe creates no live-provider coverage. |
| SET-04 | Require evidence of control before associating a private origin or a key directory with an operator. Record owner, evidence, reviewer and expiry. | Use a fresh, expiring challenge on a preapproved HTTPS origin or an independently reviewed organizational record. Reject a reused, expired or wrong-origin challenge. No verification until approved. |
| SET-05 | Define explicit profile states. Draft and pending changes have no effect. Require independent publication. Support suspension and retirement. | Draft or pending material cannot produce positives. A known suspended profile fails with PROFILE_SUSPENDED. A retired name alone yields claimed with PROFILE_RETIRED. Historical results stay intact. |
| SET-06 | Expose setup and health status with a reason, responsible role and next action for incomplete or degraded integrations. | A second engineer integrates from the published instructions, diagnoses an expired source and restores service without editing database records. |

### Minimum control surface

Document authenticated management operations for applications, route policies, credentials, profiles, approvals and health. A dashboard action and the corresponding API operation must use identical authorization and audit rules.

The operator control check starts only after a maintainer approves the proposed origin for retrieval. Keep that retrieval permission separate from approval to trust the operator.

## Registry and trust administration

*Functional requirements · PDF page 6*

A profile is the reviewed mapping between an operator, a product, an execution mode and the evidence accepted for that mode.

| ID | Required behavior | Acceptance criteria |
| --- | --- | --- |
| REG-01 | Assign stable identifiers to the operator, product and profile. Store names, aliases, mode and status independently. | Rename a product and add another mode. The original IDs stay stable, the second mode receives a different ID and old results retain the original label. |
| REG-02 | Store token rules, signer IDs, methods, approved source URLs, required checks, expiry limits, proof scope, owner and citations. | Reject a publish request missing its operator, owner, review date or source. A profile lacking a documented proof method supports recognition only. |
| REG-03 | Stage additions and edits. Require a second authorized reviewer for new trust origins, mappings, ownership or weaker checks. | A proposal stays inactive. Reject self-approval and stale base revisions in the API and UI. Record old and new values, actor, UTC time and reason. |
| REG-04 | Resolve duplicates explicitly. Keep private registrations scoped to the owning organization, application and environment. | Two organizations may register the same display name. Neither profile can replace a public mapping or become visible in the other organization. |
| REG-05 | Publish atomically and support rollback. Retain revision history and emergency suspension separately. | A read uses one revision even during concurrent changes. Recheck suspension and revocation before a fresh positive. Restoring an old profile cannot reactivate withdrawn trust. |
| REG-06 | Refresh approved material on schedule and on demand. Validate origin, schema, age and change limits. | Reject invalid data. A valid authoritative removal disables the key immediately. Quarantine unexpected changes and stop affected positives if withdrawal is uncertain. |
| REG-07 | Record support by operating mode. Separate documentation review, controlled tests and observed provider traffic. | A simulated success changes only the test count. The list and export reconcile under each filter. Retired profiles no longer contribute to active coverage. |

> **Source policy**
>
> Product directories can suggest candidates. Enable verification only after reviewing the operator’s own evidence or proving control of a custom origin. Keep live, controlled and simulated sources isolated.

Keep each signer origin tied to keys from its reviewed source. A directory copy without authenticated provenance cannot establish the origin. No source renewal may restore an explicitly revoked key. [R2](https://datatracker.ietf.org/doc/html/draft-ietf-webbotauth-httpsig-protocol-01)

## Capture the request and recognize claims

*Functional requirements · PDF page 7*

The verifier relies on a trusted website integration. The incoming client can supply a claim, but it cannot choose the identity profile, tenant or final result.

| ID | Required behavior | Acceptance criteria |
| --- | --- | --- |
| CAP-01 | Collect the original method, scheme, authority, target, relevant ordered headers, connection source and server receipt time. | Preserve repeated header instances, query order and escaped path bytes during verification. An input containing encoded characters verifies against the captured representation. |
| CAP-02 | Derive the action and resource class from a registered server route. Use the integration credential to resolve ownership. | Reject foreign ownership fields and mismatched routes. The operation is selected by the trusted route. Ignore browser-provided identity outcomes, clocks and source assertions. |
| CAP-03 | Honor forwarding information only through configured trusted ingress and an unambiguous proxy chain. | Ignore forwarded values on direct traffic. A trusted chain returns the expected client address. Ambiguity makes a mandatory network check unavailable. |
| CAP-04 | Process signatures even without a User-Agent. Parse versioned product tokens and approved private declarations independently. | An exact token with a new version resolves to the same profile. An embedded partial name stays unresolved. A generic browser bearing a valid recognized proof still reaches verification. |
| CAP-05 | Preserve every plausible match. Resolve aliases using explicit priorities and independent evidence. | Reordering the registry has no effect. Two equally plausible declarations without enough proof yield claimed and a null product. An unrelated crawler label cannot hide an eligible proof. |
| CAP-06 | Separate missing proof from capture loss. Verify before a transformation if the original values cannot survive the proxy. | Missing mandatory proof on an intact capture yields failed. Known loss of required signed input yields unavailable. Evidence of a changed covered value on an intact capture yields failed. |

### Where to verify

Capture original HTTP components at the first trusted ingress. If they cannot be preserved, use a local verifier there. The service must authenticate its result and bind it to the same app, observation and time. A CDN category or untrusted success header cannot stand in for the checks.

> **Integration check**
>
> Before a public run, compare the same controlled request directly and through the deployed ingress. Reconcile operator, coverage and reasons. Log capture loss separately from an invalid signature. [R6](https://developers.google.com/crawling/docs/crawlers-fetchers/allow-google-agent)

## Corroborate the source network

*Functional requirements · PDF page 8*

A current provider-specific rule can support a claim about infrastructure. The service reserves verified for an accepted signature with all required checks passing.

| ID | Required behavior | Acceptance criteria |
| --- | --- | --- |
| NET-01 | Use only the address set approved for this operator and mode. Label rules as required or advisory and record whether a range is exhaustive. | An address on another product’s list gives no credit. A shared hosting provider, autonomous system or VPN label cannot corroborate an operator by itself. |
| NET-02 | Use a maintained IP library for IPv4 and IPv6 ranges. Normalize for comparison and reject malformed input. | Test the first and last address in each range, adjacent misses and equivalent IPv6 forms. Missing trusted source data yields unavailable when the check is required. |
| NET-03 | For documented DNS profiles, check a reverse lookup, an approved domain suffix at a label boundary and a forward match to the original address. | Test a valid hostname, a lookalike suffix and a hostname resolving elsewhere. A required timeout is unavailable. A definitive mismatch fails an exclusive rule. [R10](https://developers.google.com/crawling/docs/crawlers-fetchers/verify-google-requests) |
| NET-04 | Declare whether multiple methods are alternatives or jointly required. Keep a record of the outcome for every applicable method. | Remove one source at a time. Any accepted path satisfies an alternative group. If all paths conclusively fail, fail the group. A remaining unavailable path keeps an unresolved group unavailable. |
| NET-05 | Refresh in the background. Store the source revision, last successful validation, next refresh and hard expiry. Honor shorter provider validity. | For a one-hour refresh and six-hour expiry, a failed update at hour one warns. Use the last good data until hour six or earlier provider expiry. Stop at that boundary. |
| NET-06 | Report a definitive miss separately from a stale list, missing input and an advisory miss. | An advisory miss alone cannot fail identity or trigger impersonation. A miss against a current exhaustive required range fails. Stale required data yields unavailable without a finding. |

### Controlled network example

Register the fictional ExampleFetch with optional signing. Set an advisory, corroborating test range of 192.0.2.0/28. With its token, 192.0.2.7 matches. An address of 192.0.2.16 leaves the name claimed. Under an exhaustive required rule the same miss fails.

> **What a miss means**
>
> Only an explicitly documented, exclusive source rule supports a conflict finding. A required rule may fail without a finding. A stale list cannot establish a contradiction. Retain the matched rule and age, never the visitor’s address.

## Verify signed HTTP requests

*Functional requirements · PDF page 9*

Use a maintained RFC 9421 implementation and a reviewed Web Bot Auth profile. Pin the protocol revision and compatibility cases in the release manifest. [R1](https://www.rfc-editor.org/rfc/rfc9421.html) [R2](https://datatracker.ietf.org/doc/html/draft-ietf-webbotauth-httpsig-protocol-01)

| ID | Required behavior | Acceptance criteria |
| --- | --- | --- |
| SIG-01 | Parse each signature label with its matching input, signer identifier and covered components. Enforce the selected format. | Interoperate with the pinned dictionary form and the approved legacy form. Reject mismatched signer members, duplicate labels and malformed applicable proof. Evaluate original values before normalization. |
| SIG-02 | Use only reviewed HTTPS directories. Bind the full approved signer identifier to its key source. Check key use, type and validity at decision time. | Unapproved sources trigger no fetch. Reject malformed directories, wrong key use and out-of-window keys. A key found only under another signer cannot verify this claim. |
| SIG-03 | Verify the signature over exactly its covered fields. Enforce required components, key type, algorithm allowlist and profile parameters. | A reference request passes. A changed protected value, missing required component or prohibited algorithm fails with a distinct reason. A valid network match cannot rescue it. |
| SIG-04 | Enforce creation, expiry, age and clock skew using verifier time. Reject impossible intervals. Block positive decisions if the clock is unreliable. | With zero skew and a 300-second lifetime accept at creation and second 299. At second 300 return SIGNATURE_EXPIRED. Future creation fails. An unhealthy clock yields unavailable. |
| SIG-05 | Cache reviewed keys and share at most one refresh per source for concurrent misses. Do not resolve arbitrary URLs. | A known, current key remains usable within source lifetime. A confirmed absent new key stays unresolved after one refresh. A necessary refresh outage yields unavailable. |
| SIG-06 | Handle rotation, removal and emergency revocation. Enforce the current provider key set across all replicas. | During overlap both approved keys work. Remove the old key on authoritative withdrawal. Record withdrawn identifiers separately from never-seen keys. No replica may return a fresh positive after revocation. |
| SIG-07 | Evaluate each proof independently. Do not borrow identity, fields or trust across labels. | An unrelated unsupported extra proof cannot overturn an otherwise valid result. Record it as unsupported. Contradictory applicable proof must be resolved under the conflict rules. |

The controlled profile requires the dictionary signer member covered under the correct label, @authority or @target-uri, created, expires, keyid and tag web-bot-auth. Use Ed25519 and the draft’s key thumbprint rule. Respect provider cache limits independently of each signature clock. [R2](https://datatracker.ietf.org/doc/html/draft-ietf-webbotauth-httpsig-protocol-01) [R4](https://developers.openai.com/commerce/agent-access) [R7](https://developers.google.com/crawling/docs/crawlers-fetchers/web-bot-auth)

## Show what the signature protects

*Functional requirements · PDF page 10*

Evaluate operator identity and action coverage separately. A signer can authenticate a destination host without signing the requested resource. [R1](https://www.rfc-editor.org/rfc/rfc9421.html) [R2](https://datatracker.ietf.org/doc/html/draft-ietf-webbotauth-httpsig-protocol-01)

| ID | Required behavior | Acceptance criteria |
| --- | --- | --- |
| BND-01 | Define critical fields per server route. For a catalogue read require method, authority, path and any query fields that change the result. | Signing the host and signer alone allows only limited binding. Require the method and full action target for complete catalogue coverage. A valid signature can still identify the operator. |
| BND-02 | For body-dependent routes, require a signed Content-Digest and recompute it against the original content at trusted ingress. [R3](https://www.rfc-editor.org/rfc/rfc9530.html) | A matching digest can complete coverage. A mismatch yields failed binding. An unavailable required recomputation yields unavailable binding. Never forward the raw body. |
| BND-03 | Report covered components and critical omissions for each signer. Keep transport identity independent of user approval. | Two independent signatures cannot be pooled into complete coverage. An unsuccessful signature cannot yield complete binding. An unsigned critical field keeps binding limited. |
| BND-04 | Atomically reserve a signed single-use nonce per key and signed audience through expiry plus tolerance. Require a fresh nonce for each new controlled request. | Two concurrent uses yield one success and one PROOF_REPLAY. Missing mandatory nonce fails. Required store outage yields unavailable. An invalid signature consumes no nonce. |
| BND-05 | Make reusable signatures explicit. Never invent a provider replay guarantee. | A valid reusable signature shows replay as limited. A caller cannot select a weaker replay profile. Evaluate each new request independently. |

### Binding vocabulary

| Value | Meaning in the API and dashboard |
| --- | --- |
| **complete** | One accepted proof covers every critical component of the mapped action. |
| **limited** | A valid proof leaves one or more critical fields unsigned. |
| **absent** | There is no applicable action proof. Network-only results use this state. |
| **failed** | The supplied proof is invalid for the covered data, or content contradicts its signed digest. |
| **unavailable** | The service lacks information needed to decide coverage or cannot establish a usable proof. |

For a body-dependent profile that requires integrity, a confirmed digest mismatch also fails identity. Failure to perform the required content check yields unavailable. For optional checks keep the operator decision independent.

## Explain conflicts and preserve evidence

*Functional requirements · PDF page 11*

Every assessment has one primary result. A separate investigation finding requires a documented contradiction that an analyst can inspect.

| ID | Required behavior | Acceptance criteria |
| --- | --- | --- |
| DEC-01 | Apply the decision table on page 3. Show a sanitized claim. Populate supported operator, product and instance fields independently. | A claimed label is visible as a claim. The operator field is null without positive support. A key shared across products can establish the operator but leaves product and instance null. |
| DEC-02 | Return a stable primary reason, a readable explanation, per-check status, evidence scope, source age and the revisions used. | Repeat with the same inputs, versions, clock and initial replay state. Reasons and states agree. Later analysis uses a new linked record and cannot rewrite the original. |
| DEC-03 | Flag suspected impersonation only when a valid incompatible signer or definitive exclusive network conflict contradicts an exclusive claim. | A claims exclusivity, but only B signs without a valid mapping. Fail A and preserve B’s success. For an exclusive range conflict, cite the claim, current source and mismatch. Each event links to one finding. |
| DEC-04 | Honor documented intermediaries. Separate absent, stale, expired, invalid and temporarily unavailable evidence. | An authorized intermediary may represent only the approved operator and route. An expired signature, invalid signature alone or a source outage creates no impersonation finding. |
| DEC-05 | Group repeat conflicts by tenant, application, environment, profile and reason in a fixed five-minute window. Keep individual events. | Three distinct conflicts in one window link to one finding. An identical API retry adds nothing. The first event at the next window boundary starts a new finding. |
| DEC-06 | Track finding status, owner and reason. Allow an analyst to investigate, resolve, dismiss and reopen with an audit entry. | A second analyst can reconstruct every transition. Closing a finding never changes the original assessment. A read-only client cannot modify the case. |

### Tie-breaking example

An invalid Google-Agent signature with a current network match yields **failed**. Preserve the network success. An invalid signature alone never raises an impersonation finding.

> **Case history**
>
> Use UTC windows anchored at multiples of five minutes. A new event never silently reopens a dismissed case. Record the occurrence, notify its owner and require a reason for a status change. Historical assessment references remain stable.

## Decisions for difficult cases

*Decision contract · PDF page 12*

Use these cases as a shared reference for the implementation, SDK, analyst view and test suite. Each row assumes no other decisive evidence.

| What the site observed | Identity and primary reason | Finding or explanation |
| --- | --- | --- |
| Generic browser. No eligible proof or declaration. | **unknown** · NO_AGENT_EVIDENCE | No finding. Human presence is unproven. |
| A recognized name with optional signing and no other proof. | **claimed** · NAME_ONLY | Do not assign the operator. |
| Declared product and current approved range match. Network-only path allowed. | **corroborated** · SOURCE_RANGE_MATCH | Infrastructure evidence only. Action binding is absent. |
| Trusted signer, valid lifetime, mandatory rules pass. Only the host and signer are covered. | **verified** · OPERATOR_SIGNATURE_VALID | Operator scope only. Binding limited. Report any reuse risk. |
| Approved, optional proof has an unknown key after successful refresh, despite a network match. | **claimed** · KEY_UNRESOLVED | Show both checks. No fallback to network trust. |
| Same lookup, but required refresh failed and no usable key exists. | **unavailable** · KEY_SOURCE_UNAVAILABLE | Record the outage. No finding. Assess a later request independently. |
| Missing required signature on intact capture. | **failed** · SIGNATURE_REQUIRED | Failure alone is insufficient for impersonation. |
| Known loss of required evidence at a proxy. | **unavailable** · CAPTURE_INCOMPLETE | Check the integration. Never guess what was missing. |
| Invalid applicable proof and matching network. | **failed** · SIGNATURE_INVALID | Show both outcomes. No automatic finding. |
| Two equally supported claims, no proof resolving them. | **claimed** · AMBIGUOUS_CLAIM | Do not select an operator or product by record order. |
| A claims exclusive identity. Only B signs and no intermediary rule applies. | **failed** · SIGNER_CONFLICT | Suspected impersonation. Preserve the independent B check. |
| Same proof, with an active, route-specific relationship allowing B to sign for A. | **verified** · APPROVED_INTERMEDIARY | Identify B as actual signer. Show representation of A separately. |

Verify the last case only if every required check passes. For an intermediary, never present A as the signing key holder. A verification outage or a missing name cannot create a conflict on its own.

## Assessment API and retry behavior

*Developer contract · PDF page 13*

Expose a versioned REST API over TLS. Publish an OpenAPI description, typed SDK and runnable examples. Only an authenticated server integration may submit an observation.

| Method and route | Behavior and required checks |
| --- | --- |
| **POST /v1/assessments** | Use application credentials and Idempotency-Key. Return 200 with the stored assessment for any completed identity outcome, including failed and unavailable. |
| **GET /v1/assessments/{id}** | Return the original redacted assessment. Unknown, expired and out-of-scope resource IDs return 404. |
| **GET /v1/assessments** | Require investigation access. Support request ID, date range, operator, mode, state, method and finding filters. Apply a stable cursor with a deterministic tie-breaker. |
| **GET /v1/profiles** and **GET /v1/findings** | Restrict by permission and scope. List profile health and investigation summaries. Document separate authenticated routes for all review and case actions. |

### Persistence and errors

| ID | Required behavior | Acceptance criteria |
| --- | --- | --- |
| API-01 | Scope idempotency to tenant, app, environment and operation for 24 hours. Compare protected fingerprints of the complete observation. | Ten parallel retries produce one ID and one proof consumption. Return the original decision time and Idempotency-Replayed header on repeat responses. |
| API-02 | Distinguish retry from proof reuse. Use a unique request ID for each observed HTTP request. | Changed evidence under the same key, or a new key for a retained request ID, returns 409. A new observation with a reused single-use proof fails its replay check. |
| API-03 | Commit the result and proof consumption consistently. Recover cleanly from interrupted writes. | An unconfirmed commit returns 503 and no invented verdict or ID. An exact authorized retry returns the committed result or safely completes once. |
| API-04 | Validate input and enforce per-application limits. Use a stable error code and an opaque correlation ID. | Test 400 malformed input, 401 bad credential, 403 missing scope, 413 oversize, 429 quota and 503 unavailable service. A transport error has no identity state. |

Return 409 for retained request IDs at or after hour 24. A shorter deletion policy ends retry availability earlier. Always recheck access. A retry never reauthorizes an action. Assess malformed proof in a valid observation. Reject a malformed API envelope with 400.

## What the integration must send

*Developer contract · PDF page 14*

Publish a machine-readable OpenAPI contract with required fields, constraints, nullability, examples and errors. Reject unknown input fields and unsupported combinations before assessing evidence.

| ID | Required behavior | Acceptance criteria |
| --- | --- | --- |
| OBS-01 | Require an authenticated POST, JSON, an opaque Idempotency-Key and a request_id unique to one observed request. Require observed_at in UTC. | Use the service clock for signature validity. Reject a missing field, invalid time or client-selected tenant. An observation time supplied by an integrator cannot revive expired evidence. |
| OBS-02 | For direct verification send the original http.method, scheme, authority, target and ordered header pairs. Include source.origin and a trusted source.ip when available. | Preserve exact request-target encoding and repeated field order. A direct observation with no source address cannot pass a required IP check. Reject a malformed IP. |
| OBS-03 | Preserve Signature-Agent, Signature-Input, Signature and every required signed field. Treat header values and paths as transient. | Reject an ambiguous API representation. If protected original material cannot be exported, use the trusted ingress method below. Never silently reconstruct a lost field from a normalized URL. |
| OBS-04 | An ingress reference requires a registered, authenticated verifier. Bind to tenant, app, environment, request, action, time and profile. | Reject wrong issuer or scope with 403, mixed input with 400 and stale or reused references with 409. An exact authorized API retry may retrieve the original result without consuming a reference twice. |
| OBS-05 | Link an action with a body to an ingress digest comparison. Keep the body and sensitive covered values at the site. | In a controlled POST, compare the original bytes to the signed digest. Record a match, mismatch or unavailable check. A digest supplied by a browser alone cannot establish integrity. |

### Two valid integration paths

**Direct.** Submit only necessary headers. Never forward credentials, cookies or sensitive fields. Use ingress verification if any are needed. Derive the action from the route. A supplied action must match. Require capture status and a reason for any known loss.

**At ingress.** Verify before rewriting. Use a mutually authenticated channel and a single-use reference valid for less than 60 seconds. Bind it to the verifier, original request, app, action, checks and policy revision. Recheck current suspension and revocation at commit.

Document both paths in the OpenAPI schema as mutually exclusive inputs. Reject mixed envelopes. A documented capture gap in a valid observation can yield unavailable. A forged integration assertion fails authentication.

## Results, errors and operational limits

*Developer contract · PDF page 15*

A completed assessment is a durable decision. An API error describes why the service could not receive, authorize or store an observation. Keep the two contracts separate.

| ID | Required behavior | Acceptance criteria |
| --- | --- | --- |
| RES-01 | Return the fields shown on page 16. Require identity scope, claim, operator, product and instance keys. Use null when unsupported. | Round-trip the example through POST, GET, the SDK and dashboard. Only verified and corroborated results may populate the primary operator. Preserve independent signers in checks. |
| RES-02 | Return each check’s method, outcome, reason, evidence scope, source reference, revision and UTC time. Include refresh time where applicable. | For a signed request show its label, covered components, omissions and profile limits. For a failed network check show the source age and the role of the rule. Omit raw proof. |
| RES-03 | Publish reason codes in the schema. Return identity, binding, replay, findings and limitations separately. Enforce the state priority on page 3. | Permute check completion order. The primary reason and outcome stay stable. An unavailable mandatory check is HTTP 200 if the assessment can be committed. |
| RES-04 | Return an error object with code, correlation_id, retryable and a safe message. Document timeouts, limits and SDK error handling. | An error contains no identity state. Retry an eligible transport exception, 429 or 503 with the same key and payload. Honor Retry-After and the total deadline. Never retry a completed result automatically. |

### Deterministic reason selection

Within the winning state prefer an exclusive contradiction, then suspended or revoked trust, invalid proof, time or replay failure, required network failure, then the remaining check codes. Break ties by stable check ID, then reason code. Retain all other reasons. Limitations never override an identity state.

Use replay values **enforced**, **limited**, **unavailable** or **not_applicable**. Show enforced on a passed or duplicate-rejected single-use check and limited on reusable proof. Report a required store outage as unavailable. Use not_applicable when no replay check applies.

> **Reference deployment limits**
>
> Use 64 KiB per JSON submission, 64 header pairs, 100 results per page and 10,000 rows per export. Set 200 submissions per second per application for the reference run. Exceeding a body limit yields 413, invalid field counts yield 400 and excess rate yields 429. Reject oversized exports with a filter hint.

Use a default SDK deadline of four seconds, at most two retries and bounded backoff. Return a typed error when the remaining budget is insufficient. These settings are acceptance defaults.

## A complete request and response

*Developer contract · PDF page 16*

This controlled fixture uses a fictional profile, a documentation-only address and a fixed clock. It exercises the network-only path without contacting any operator.

### Submit the observation

POST to **/v1/assessments** as the test application with JSON and Idempotency-Key demo-041. Register ExampleFetch for catalogue.read using the advisory range on page 8. Set the clock to the illustrated UTC time.

```json
{
  "request_id": "req_041", "action": "catalogue.read",
  "observed_at": "2026-12-22T10:00:00Z",
  "http": {
    "method": "GET", "scheme": "https", "authority": "shop.example",
    "target": "/products/41", "headers": [["user-agent", "ExampleFetch/1.0"]]
  },
  "capture": {"status": "intact"},
  "source": {"ip": "192.0.2.7", "origin": "direct"}
}
```

### Expected assessment   /   HTTP 200

```json
{
  "assessment_id": "as_041", "request_id": "req_041",
  "application": "catalogue", "environment": "test",
  "observed_at": "2026-12-22T10:00:00Z", "assessed_at": "2026-12-22T10:00:00Z",
  "action": "catalogue.read", "resource_class": "product",
  "identity": {
    "claim": "ExampleFetch", "claim_source": "user-agent",
    "state": "corroborated", "scope": "operator",
    "operator": "example_ops", "product": null, "instance": null
  },
  "mode": "direct_api", "latency_ms": 12, "reason": "SOURCE_RANGE_MATCH",
  "summary": "The source matches the approved operator network.",
  "checks": [{
    "id": "net_1", "role": "advisory", "method": "ip-ranges",
    "outcome": "pass", "scope": "operator",
    "reason": "SOURCE_RANGE_MATCH", "source": "demo_list", "revision": "3",
    "checked_at": "2026-12-22T10:00:00Z", "refreshed_at": "2026-12-22T09:50:00Z"
  }],
  "binding": {"state": "absent", "covered": [],
              "missing": ["@method", "@target-uri"], "replay": "not_applicable"},
  "findings": [], "limitations": ["NETWORK_ONLY", "NO_ACTION_PROOF"],
  "versions": {"registry": "r3", "profile": "fetch.1",
               "policy": "read.1", "verifier": "build.7"}
}
```

### Acceptance check

Retrieve **GET /v1/assessments/as_041** and compare every field. Repeat with a new key and request ID from 192.0.2.16. Expect claimed, no operator and absent binding. IDs and latency are illustrative.

Use a fresh approved source revision. Keep raw input values out of the stored assessment.

## A verified operator with limited coverage

*Developer contract · PDF page 17*

A signature can establish who signed for a domain while leaving the requested page unprotected. The SDK and dashboard must show both facts together.

### Controlled signed example

Use an isolated ExampleBrowse profile allowing reusable and optional signatures. Sign the destination authority and signer member. A catalogue read also requires method and full target for complete coverage. Use a fresh fixture for each variation.

> **Expected analyst explanation**
>
> Example Ops signed for this destination. The signature omits the method and target. It cannot establish which product page the signer requested. This profile permits reuse until expiry.

### Selected response fields

```json
{
  "identity": {
    "claim": "ExampleBrowse", "state": "verified", "scope": "operator",
    "operator": "example_ops", "product": null, "instance": null
  },
  "reason": "OPERATOR_SIGNATURE_VALID",
  "binding": {
    "state": "limited", "covered": ["@authority", "signature-agent"],
    "missing": ["@method", "@target-uri"], "replay": "limited"
  },
  "findings": [],
  "limitations": ["UNSIGNED_METHOD", "UNSIGNED_TARGET", "REUSABLE_PROOF"]
}
```

### Change one condition at a time

| Variation | Expected result | Explanation |
| --- | --- | --- |
| Sign the method and full target too. | verified / complete | The same signer covers all critical read fields. Replay remains limited. |
| Change a covered target after signing. | failed / failed | The observed target contradicts the signature. No automatic accusation of impersonation. |
| Lose a required signed field in a known proxy rewrite. | unavailable / unavailable | The verifier cannot reconstruct the original input reliably. |
| Send only the name under an optional signing rule. | claimed / absent | Keep the name as a claim. There is no accepted signer or action proof. |

The component list is for display. Preserve the actual label and dictionary-member selector in the check. For a replayed single-use proof, fail the identity and never show complete action coverage.

## SDK, dashboard and sample site

*Integration and investigation · PDF page 18*

A developer should be able to integrate a second application from the published instructions. An analyst should be able to explain any result from its assessment ID.

| ID | Required behavior | Acceptance criteria |
| --- | --- | --- |
| UX-01 | Provide a server SDK for one supported runtime with typed results, authenticated submission, retrieval, deadlines and retry handling. | A clean example runs with configuration and a credential. Retry eligible transport failures within the deadline using the same key. Respect Retry-After and never retry a completed assessment. |
| UX-02 | Provide middleware for at least one framework. Preserve original evidence and isolate the website’s own access policy. | Integrate a second route in a separate minimal app. Disable JavaScript and repeat. A verifier timeout surfaces as an explicit service error without inventing an identity or an access decision. |
| UX-03 | Show a live, authenticated event list. Include UTC time, request ID, route label, claimed name, supported operator, state, method and measured latency. | On the reference setup the first 100 committed cases appear within five seconds each. After reconnect there are no duplicates or gaps. Distinguish stale, empty and failed views. |
| UX-04 | Provide a detail view with all checks, source freshness, signed coverage, replay limitations, findings and version references. | From one row, identify the decisive check and every inconclusive check. Search by request ID. The API and dashboard agree on state, scope, reasons and time. Text labels work without color. |
| UX-05 | Provide filters, summary counts and redacted export. Keep public traffic, custom integrations and synthetic fixtures distinguishable. | A paginated filter and its redacted export agree at one snapshot while new events arrive. Recheck authorization before delivery. Exclude simulations and excluded roles from live totals. |
| UX-06 | Provide profile health and finding views. Show last refresh, expiry, reviewer history and linked assessments. | An analyst can move from a warning to affected assessments. A reviewer can inspect a proposed update and its effect on reference cases before publication. |
| UX-07 | Deploy a read-only demonstration catalogue with search, results, product details and a separate private dashboard. | Correlate run, listing and product reads at trusted ingress. Discard raw URLs. The browser sees neither dashboard credentials nor operator trust configuration. |

SDK errors must preserve the opaque correlation ID. Show waiting, empty, restricted, failed and recovered dashboard states in text. A positive badge must name the supported entity and limitations.

## Protect the evidence and the trust store

*Security and operations · PDF page 19*

Scope every operation to an organization, application and environment. Deny access by default and check permissions again when retrieving, retrying or exporting data.

| ID | Required behavior | Acceptance criteria |
| --- | --- | --- |
| SEC-01 | Separate submit, read, investigation, export, proposal, approval and administration permissions. Management requires authenticated sessions. | Use overlapping IDs in separate tenants, apps and environments. Deny cross-scope queries, links, counts or exports. Recheck role changes on each operation. |
| SEC-02 | Restrict remote sources to preapproved HTTPS origins, paths and content types. Revalidate resolved addresses on connection. [R11](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html) | Reject redirects, unapproved origins, private and link-local destinations. Bound remote input to 1 MiB and one second per reference fetch. No caller-controlled destination. |
| SEC-03 | Encrypt data in transit and at rest. Store credentials in a secret manager. Separate signing, test and verification secrets. | Rotate application credentials without changing stored records. Verify that the verifier holds no operator private key. Live profiles reject test credentials and trust roots. |
| SEC-04 | Retain only approved summaries. Drop raw targets, IPs, cookies, tokens, signatures, credentials, request bodies and sensitive query values after processing. [R12](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html) | Seed markers in each forbidden field. Inspect application logs, traces, errors, stored events, exports, interface views and backups. No marker appears. Treat displayed input as inert text. |
| SEC-05 | Audit privileged reads, approvals, failed administrative actions, exports, role changes and revocations. Preserve integrity. | Record actor, operation, time, target, outcome and reason. Detect modification of an isolated audit copy. An analyst cannot rewrite the result or audit history. |
| SEC-06 | Apply configurable retention to storage, indexes, retry records and managed exports. Reapply deletions on restore. | Expire assessments after 30 days and audit metadata after 90 by default. Deny access at expiry. Purge online copies within 24 hours and expire backups within 30 more days. Shorter policies win. |
| SEC-07 | Restore encrypted backups safely. Reapply deletions, suspensions, revocations and outstanding proof reservations before serving. | A restored replica cannot issue a new positive for revoked trust or replayed single-use proof. Block affected checks if current safety state cannot be restored. |

Only analysts with an export grant may export. Maintainers propose. Independent reviewers approve or suspend. Administrators configure access and retention. Combined roles never permit self-approval. Never expose administrative routes to a demo visitor.

## Measure correctness and reliability

*Quality requirements · PDF page 20*

Run the reference workload on a recorded deployment. These repeatable test thresholds describe the required engineering target. No production performance is implied.

| ID | Required behavior | Acceptance criteria |
| --- | --- | --- |
| NFR-01 | Run one minute of warm-up followed by 100 assessments per second for 15 minutes. Use two serving replicas and prewarmed sources. | For 90,000 distinct valid calls split equally across signed, network, claimed and unknown cases require p95 ≤100 ms, p99 ≤250 ms and fewer than 90 unexpected failures. Measure receipt to durable response. |
| NFR-02 | Measure fresh-source and degraded-source behavior separately. Set a shared one-second dependency budget and a 1.5-second server deadline. | Delay a required key source, feed and DNS lookup separately past the budget with no usable cache. Return unavailable within the deadline. Recover without restarting the service. |
| NFR-03 | Run the deterministic suite on each release, including all profile variations and negative controls. | All expected states, scopes and findings match. Require zero incorrect verified results, zero unsupported impersonation findings and zero false operator assignments on ordinary browser controls. |
| NFR-04 | Exercise version changes, credential rotation, concurrent writes and restart under traffic. | No duplicate logical event, mixed revision or fresh acceptance of revoked trust. After restoring a failed dependency, normal processing resumes within five minutes. |
| NFR-05 | Expose per-method latency, errors, state counts, profile freshness, refresh failures, retries and readiness without sensitive labels. | Simulate a feed expiry or check regression. The alert identifies the affected source or profile within five minutes. The dashboard reconciles with stored records. Clear the alert after recovery. |
| NFR-06 | Document limits for request size, header count, rate and export size before testing. Enforce per application. | Test each configured limit and one unit above it. Handle malformed traffic without a crash. An over-quota application cannot exhaust another application’s reserved capacity. |

### Evidence to attach

Use 22,500 calls per class. Measure nearest-rank percentiles over the full scheduled workload. Count missing or timed-out requests as failures and charge at least the server deadline. Report overall and per-method latency. One incorrect positive is a correctness failure regardless of error rate.

Record hardware, build, source versions, clock, cache state and commands. Include unexpected upstream latency. Simulate load only against controlled components. Use real providers only for permitted functional visits.

## Verification and decision tests

*Test plan · PDF page 21*

Implement deterministic tests against controlled operators, isolated network fixtures, a fixed clock and a known replay state. Reset state between cases unless the case explicitly tests history.

| Case | Input and requirement family | Expected result |
| --- | --- | --- |
| T01 | CAP, DEC  /  Ordinary browser, no declaration. Repeat with a crawler-only profile and then an eligible proof. | Unknown on the ordinary browser. Crawler alone is out_of_scope. An eligible signature is evaluated regardless of the crawler label. |
| T02 | REG, CAP  /  Optional proof missing, unknown label, overlapping names and a versioned exact alias. | Claims remain unverified. Embedded substrings cannot resolve a profile. An ambiguous alias leaves the product null. |
| T03 | NET  /  Page 16 fixture, both IP families, wrong lists, mandatory and advisory misses. | Only an approved match corroborates. Exhaustive required miss fails. An advisory miss alone leaves claimed. Test both boundaries and adjacent addresses. |
| T04 | NET  /  Approved DNS fixture with good and mismatched forward answers, suffix lookalike and timeout. | Only the complete DNS match can corroborate. A definitive exclusive contradiction fails. Required timeout is unavailable. |
| T05 | SIG  /  RFC 9421 test vectors and an independent implementation of the pinned Web Bot Auth draft. | Verify inputs generated independently. Reject wrong labels, disallowed algorithms and unknown trust origins. Record library and version. [R1](https://www.rfc-editor.org/rfc/rfc9421.html) [R2](https://datatracker.ietf.org/doc/html/draft-ietf-webbotauth-httpsig-protocol-01) [R15](https://github.com/cloudflare/web-bot-auth) |
| T06 | SIG, BND  /  Sign a catalogue read, vary a covered target, then repeat with a valid host-limited proof. | Full read yields verified and complete. A changed covered target fails. A valid host-limited proof yields verified and limited. |
| T07 | SIG  /  Test creation, second 299, second 300, future creation, missing time, reversed interval and an unhealthy verifier clock. | With zero skew the first two pass. Expiry and invalid time inputs fail with distinct reasons. An unhealthy clock yields unavailable. |
| T08 | SIG, REG  /  Rotate a key, revoke the old one, and try an unknown key after a good or failed refresh. | Both current overlap keys pass. Withdrawn key fails. A new unresolved key after a good refresh stays claimed when declared. A necessary refresh outage is unavailable. |
| T09 | BND  /  Fresh matching body digest, altered body, absent content observation and two unrelated signatures. | A signed digest with complete coverage passes. Mismatch fails binding. Missing required recomputation yields unavailable. Never pool proof from unrelated signers. |

Prepare isolated fixtures for every supported header format. Check a real provider’s format with publisher examples when available. Do not sign for another operator or count a controlled fixture as provider evidence.

## Integration, recovery and security tests

*Test plan · PDF page 22*

Exercise fresh installation, normal operation, failure and recovery on the same build. Separate deterministic integration tests from provider-dependent observations.

| Case | Input and requirement family | Expected result |
| --- | --- | --- |
| T10 | CAP, SIG  /  Send a signed fixture through a trusted proxy, remove a required field at ingress and repeat on an intact request with proof omitted. | Original fields survive a correctly configured proxy. Known loss yields unavailable. Missing mandatory proof on an intact request fails. Direct forwarding claims are ignored. |
| T11 | DEC  /  Test exclusive A with B signing, an approved intermediary, an exclusive range miss, invalid proof on matching IP, expiry and outage. | Only the incompatible signer and definitive exclusive miss raise findings. Record the actual signer and evidence. A network match cannot rescue invalid proof. |
| T12 | BND, API  /  Race two uses of a nonce. Test absence, invalid signature first, ten identical retries, conflicting input and replay-store outage. | One nonce use succeeds. Bad signatures cannot consume a nonce. Missing mandatory nonce fails. Retries give one ID. Changed input gets 409. Required outage yields unavailable. |
| T13 | REG, NET  /  Test update validation, concurrent publication, stale approval, suspension, bad refresh and rollback. | No mixed revisions. Prior results remain stable. Test suspension and revocation separately. An expired source cannot corroborate. |
| T14 | API, UX  /  Install from scratch. Run the page 16 example through the SDK, API and a second application. Diagnose a stale source. | Use new IDs for independent requests. Confirm isolation, redaction, filters, export and five-second display. Restore source health from the instructions. All result views agree. |
| T15 | SEC  /  Exercise all roles and scopes, approved source restrictions, seeded secrets, expiry and backup restore. | Deny unauthorized operations and unapproved retrievals. No seeded secrets are retained. A restored service honors prior deletion, suspension and replay history. |
| T16 | API, NFR  /  Interrupt a commit, restart a replica, saturate a test quota and run the two-replica workload. | No invented result or lost acknowledged event. Verify the page 20 targets. Attach latency by method, error counts, readiness and recovery timing. |
| T17 | UX, DEC  /  Run the task manually and with the registered agent. Compare observed third-party traffic separately. | Automate the API and dashboard comparison on captured IDs. Record the task, mode, identity and scope for each run. Apply the sign-off rules on page 28. |

> **Evidence required**
>
> Attach test IDs, expected results, sanitized observations and failure details. Run the assertion harness on model-generated actions without requiring identical wording from the model. Public browsing results are assessed independently.

## Trust, protocol and boundary tests

*Test plan · PDF page 23*

Run every variation on this page. Keep the control and changed conditions identical except for the variable under test. Use synthetic signers and local test doubles for external dependencies.

| Case | Exercise | What must happen |
| --- | --- | --- |
| T18 | Create a second app. Enroll two organizations with one private name. Test a valid ownership challenge, wrong binding, expiry, reuse and self-approval. | Only a fresh, reviewed mapping publishes. Check host and route restrictions. Restore a prior version after suspension. The suspension still applies. A retired name carries no positive trust. |
| T19 | Submit duplicate header pairs, encoded and reordered targets, unregistered origins, missing capture status and a mixed direct and ingress envelope. | Preserve captured order. An intact changed covered value fails. Reject malformed envelopes with 400. Documented loss yields unavailable. Sensitive signed inputs stay at ingress. |
| T20 | Compare trusted ingress and direct observation. Test wrong request, environment, route, profile, verifier, expired reference and non-idempotent reuse. | Results agree when valid. No invalid assertion yields an assessment. Reject a reference at 60 seconds. Revocation between capture and commit prevents a fresh positive. |
| T21 | Test dictionary and approved string forms, extra proof, duplicate labels, prohibited algorithms, unsupported formats, shared keys and wrong key use or dates. | Enforce each profile. No credit for an uncovered member, disabled key or shared product identity. Unsupported applicable formats block network fallback. Unrelated extra proof cannot overturn a valid result. |
| T22 | Use a new key ID in 20 simultaneous calls. Repeat with the last good set expired, then a fresh authoritative set removing an old key. | One shared refresh per source during the concurrent miss. Distinguish an unknown key, outage and withdrawn key. A late old response cannot overwrite a newer directory. |
| T23 | Compare a matched range with missing, invalid and ambiguous source input. Expire the approved list. Test a shorter provider expiry and alternative DNS path. | Malformed API address is 400. Unavailable required source yields unavailable. No stale positive or stale impersonation finding. Permit only documented alternatives. |
| T24 | Change only a body field, omit a required recomputation, then supply a matching digest without a signature. | A mismatch fails binding. Mandatory content integrity also fails identity. An unavailable mandatory check yields unavailable. A bare digest cannot identify an operator. |

For clock-sensitive cases record the verifier clock, allowed skew and source expiry. Do not depend on elapsed wall time to reproduce boundary conditions.

## Operational and product acceptance tests

*Test plan · PDF page 24*

Test the system as an integrator and an analyst would experience it. The reviewer should be able to reproduce every comparison from the supplied commands and sanitized evidence.

| Case | Exercise | What must happen |
| --- | --- | --- |
| T25 | Submit an exact retry at 23 h 59 min and at 24 h while retained. Rotate credentials, interrupt an acknowledgement and restart a replica. | Before expiry a newly authorized retry returns the same ID. At the boundary return 409. Revoked credentials fail. No duplicate event, proof reservation or finding. |
| T26 | Reverse check completion order. Compare an exclusive conflict, an authorized intermediary, an unapproved route and two equally supported aliases. | State, reason and evidence stay deterministic. Report the actual signer. No false attribution or finding from ambiguity, timeout, invalid signature alone or advisory mismatch. |
| T27 | Generate three same-window conflicts, one retry and an event exactly at the next boundary. Dismiss, investigate and reopen with distinct roles. | Expect two groups and four distinct events. Confirm audit order, ownership, reason and stable original assessments. Reject unauthorized transitions. |
| T28 | Disconnect the dashboard while new results arrive. Filter and paginate during insertion. Start an export and revoke permission before delivery. | Restore events once. Filtered totals and authorized export match the frozen snapshot. The revoked export is inaccessible. Show empty, stale, restricted and recovered states. |
| T29 | Exercise every HTTP error, the configured payload and rate boundaries and the client deadline with a delayed dependency. | Check 400, 401, 403, 404, 409, 413, 429 and 503. Only retry eligible failures within budget. A stored unavailable decision remains 200 and creates one record. |
| T30 | Test source retrieval limits and seeded secrets in all storage paths. Restore a backup after deletion, suspension and nonce consumption. | Reject unauthorized retrieval. Verify no raw data leaks. Deny expired records at once. No deleted data, revoked identities or consumed proofs reappear after recovery. |
| T31 | Repeat a detail read in one run, then on a new device and run. Include an asset, an unsigned navigation, a cached answer and a manual visit. | Each fresh response has its own code. Credit only the matched request. Assets, cached answers and other runs earn nothing. No identity carries forward. Separate incomplete and blocked runs. |

For T21 and T26 use isolated equivalents of the page 4 profiles. With the OpenAI syntax test a generic browser with valid proof and without a claim or proof. Expect verified and unknown respectively. With the Google syntax test token plus range alone, then add valid and invalid signatures. Expect corroborated, verified and failed. A stale mandatory list without replacement yields unavailable. Never assign these fixtures to a public operator.

A failed test requires a reproducible issue, correction and rerun. Preserve the original outcome. Record results by profile and mode, including inconclusive results and exclusions.

## Run a real task on the sample site

*Demonstration guide · PDF page 25*

Use a read-only website with synthetic inventory. Show the running agent, the task result and the site’s private evidence view side by side.

### Prepare a clean run

Deploy the catalogue over HTTPS with a private dashboard. Run the setup checks on page 5. Start each task with a fresh visit link. Disable caching. Issue a new confirmation code on each product detail response. Keep all answers and codes out of the prompt.

| Catalogue item | Price | Stock | Expected position |
| --- | --- | --- | --- |
| Juniper 13 | ₹32,000 | Available | First |
| Cedar 14 | ₹36,500 | Available | Second |
| Birch 15 | ₹39,000 | Available | Third |
| Hazel 14 | ₹30,000 | Unavailable | Exclude |
| Pine 16 | ₹48,500 | Available | Fourth |

> **Task prompt**
>
> Open the supplied catalogue link in a browser. Find the three least expensive laptops currently in stock. Open each of their product pages. Return the names, prices and confirmation code from each page. Do not sign in, buy anything or submit personal data.

### D01   Manual baseline

Start a clean run in a standard browser with no agent declaration. Inspect the listing and one detail request. Expect unknown and no finding. A verified human label is never an acceptable result.

### D02   Registered agent, live task

Change “in a browser” to “using the catalogue tool”. Run a real model-driven agent that chooses the required tools. Sign each live HTTP request under its own registered test operator with a fresh nonce. A fixed script that prints the expected list cannot pass.

Expect Juniper 13, Cedar 14 and Birch 15 in order, with the current prices and three matching page codes. Inspect the catalogue and each product read. Require verified operator, complete binding and enforced replay protection. In the isolated harness repeat one proof under a new observation ID. Expect failed with PROOF_REPLAY.

Use direct HTTP or a browser tool that signs at trusted dispatch. Keep its private key outside the verifier. A successful registered-agent demonstration earns no public provider credit.

## Observe public agents on the live site

*Demonstration guide · PDF page 26*

Use authorized accounts and a site you control. Run the same task in separate visits and inspect the received evidence before attributing a product or operator.

### D03   ChatGPT Cloud Browser

In a regular ChatGPT conversation, use Work if shown. Paste a fresh visit link and the page 25 task. Explicitly ask for the cloud browser. Observe the browser interaction and capture the three codes. A connected app, search result or cached answer alone is insufficient. [R4](https://developers.openai.com/commerce/agent-access) [R5](https://help.openai.com/en/articles/20001280-using-cloud-browser-in-chatgpt)

Check the actual listing and detail reads at the first trusted ingress. When an OpenAI proof is present, validate the signer, key, covered components and lifetime. Report the operator and any uncovered action fields. If a CDN consumes the proof, require the trusted ingress contract on page 14.

An unsigned visit without a declaration stays unknown. A name alone is claimed. Diagnose capture loss separately. OpenAI documents webbotauth-inbox@openai.com for site owners requesting consistent signing. Delivery of signed traffic remains an external dependency. [R4](https://developers.openai.com/commerce/agent-access)

### D04   Google-Agent

In an eligible Gemini auto browse session, provide a new link and the page 25 task. Check the task thread for remote or local execution. Record the mode and any handoff. Only assess a Google-hosted attempt for D04. A remote session alone cannot establish Google-Agent. Check the token, source and signature at ingress. [R6](https://developers.google.com/crawling/docs/crawlers-fetchers/allow-google-agent) [R7](https://developers.google.com/crawling/docs/crawlers-fetchers/web-bot-auth) [R9](https://support.google.com/gemini/answer/16821166?hl=en)

With token and a fresh dedicated network match expect corroborated. With those checks and a valid supported signature expect verified. Record any missing evidence and follow the state rules. No matching traffic leaves provider support unconfirmed.

### D05   Challenge the result

Under an isolated optional-signature profile, present the same fictional name alone and then with a valid, incompatible exclusive signer. Expect claimed, then failed plus one finding. Inspect both checks and export the redacted record. Resolve or dismiss it with a reason.

> **If a run cannot demonstrate identity**
>
> Record whether access was unavailable, the wrong mode ran, no requests arrived, or a request arrived without proof. Preserve the actual result. A simulation or a historical example cannot substitute for the missing observation.

Before sign-off, show the reviewer the code matches, the individual assessment IDs and the provider evidence for each request. A signed listing cannot give an unsigned product request a verified identity.

## Prove that the visit and result belong together

*Demonstration guide · PDF page 27*

A provider name in a prompt and a request seen at about the same time do not establish a link. Use an evidence record for each run and check the matching requests individually.

| ID | Required behavior | Acceptance criteria |
| --- | --- | --- |
| DEM-01 | Expire each new run after 15 minutes. Generate an unpredictable, unique code on every successful product detail response, including repeat reads. | Only the detail response exposes its code. No listing, URL or prompt contains a code. Two reads of the same item have distinct codes. Expired runs cannot earn new credit. |
| DEM-02 | Link run, route, item, request, assessment and response time at trusted ingress. Keep an opaque code comparison value only in the restricted demo store. | Match each answer code to one response and its exact request. Ignore assets, probes and other visits. Reject a missing or ambiguous link. The verifier stores no codes, raw URLs or transcripts. |
| DEM-03 | Test task correctness separately from identity. Compare order, prices, stock and all three codes with the inventory and responses for this run. | A prior answer fails. A successful task with unknown identity stays unknown. A verified asset or a different read of the same item earns no credit for the matched response. |
| DEM-04 | Separate each confirmation code from identity proof. Track how the incoming request was assessed and which signed components cover the action. | Allow at most the scope observed for each request. A host-only signature can verify the signer but cannot establish which catalogue item it requested. |
| DEM-05 | Keep the demo result reproducible and safe to share. Save a redacted evidence record and an access-controlled walkthrough for each run. | Record operator mode, profile revision, UTC times, expected and actual checks, requests per state, coverage, run status and reason. A second engineer can retrieve the redacted event and compare the API and dashboard. |

### D06   Independent repeat and negative control

A reviewer starts a fresh run after changing one in-stock price. Set Pine 16 to ₹34,000. Require Juniper 13, Pine 16 and Cedar 14 in that order. Run the registered agent and compare every code. Restore the catalogue before the public trials.

Open a product again manually in the same run and then on a second visit link. Both requests receive their own assessments. Verify that the agent’s code still selects only its original request.

The codes demonstrate retrieval of fresh content. They are never credentials, signature evidence or independent proof of the specific actor. Retain only opaque comparison references in the evidence report.

Example for a single run with three correct codes and one host-only signature from the expected operator. The task and signer checks can pass. Report one verified signer, zero fully bound reads and the two remaining assessments as observed.

## What constitutes a complete delivery

*Delivery and acceptance · PDF page 28*

Deliver one independently buildable repository. A second engineer must reproduce installation, the controlled demonstration and the evidence for every accepted requirement.

| Deliverable | What the reviewer must be able to reproduce or inspect |
| --- | --- |
| Architecture and design | Request sequence and trust boundaries, storage schema, protocol choices, approval path, key lifecycle, data retention and failure recovery. Trace one signed request end to end. |
| Implementation | Registry, verifier, refresh jobs, SDK and middleware, OpenAPI, catalogue, private console, controlled signer and a model-driven agent. Include safe configuration examples. |
| Deployment | One documented Docker Compose start command, migrations, seed profiles, fixtures, automated tests, readiness, rollback and operations guide. Provide an authorized live HTTPS demo URL. |
| Quality evidence | Results per requirement, interoperation and negative fixtures, measured latency, errors by profile, dependency and license inventory, security review and resolved issues. |
| Demonstration records | For D01–D06 give the build, mode, run evidence and limits. Include every attempt, with redacted request IDs, date and any blocker. Capture the reviewer’s decision. |

### Three acceptance decisions

**1   Engineering readiness.** Pass all deterministic criteria, T01–T16, the controlled part of T17, T18–T31 and D01, D02, D05 and D06. Reproduce setup independently and resolve all high or critical security issues. Report public tests separately.

**2   Public agent task.** Attempt both D03 and D04. At least one must return the correct items, prices and three fresh codes. Match all three to detail requests from the same run. Require corroborated or verified evidence for the expected operator on at least one matched request. Confirm API and dashboard agreement under T17.

**3   Public operator verification.** On a passing public task, require a verified signature from the expected operator on at least one matched detail request. Record signed fields and replay limits. A network match is insufficient. A host-only proof verifies the signer but cannot establish which item it requested.

> **Sign-off rule**
>
> Full acceptance requires all three decisions. Record pass, fail, blocked or untested for each case and provider. A missing external capability can block proof. Incorrect results fail. Record defects, fixes, reruns and remaining limitations. Claim coverage only for demonstrated modes.

## Requirement and test index

*Acceptance record · PDF page 29*

Find the requirement family and page, then read across to the requirement number. Each cell lists the tests (T) and demonstrations (D) that must include the corresponding acceptance criteria.

| Family | Page | 01 | 02 | 03 | 04 | 05 | 06 | 07 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| SET | 5 | T18, T14 | T25, T29 | T07, T19, T20 | T18 | T13, T18 | T14, T16 | — |
| REG | 6 | T02, T13 | T13, T18 | T13, T18 | T02, T18 | T13, T22 | T13, T22 | T13, T17 |
| CAP | 7 | T10, T19 | T18, T19 | T10, T23 | T01, T02, T21 | T01, T02, T26 | T10, T20 | — |
| NET | 8 | T03, T23 | T03, T23 | T04, T23 | T04, T23 | T13, T23 | T03, T11, T23 | — |
| SIG | 9 | T05, T21 | T05, T22 | T05, T06, T21 | T07 | T08, T22 | T08, T13, T22 | T11, T21, T26 |
| BND | 10 | T06 | T09, T24 | T06, T09, T21 | T12, T25 | T06, T12, T31 | — | — |
| DEC | 11 | T01, T02, T26 | T11, T26 | T11, T26 | T11, T26 | T27, T25 | T27 | — |
| API | 13 | T12, T25 | T12, T25 | T16, T25 | T19, T29 | — | — | — |
| OBS | 14 | T19, T29 | T10, T19, T23 | T19, T20 | T20 | T09, T24 | — | — |
| RES | 15 | T14, T17 | T06, T14 | T11, T26 | T25, T29 | — | — | — |
| UX | 18 | T14, T29 | T10, T14 | T14, T28 | T14, T17 | T14, T28 | T13, T27, T28 | T17, T31 |
| SEC | 19 | T15, T18, T28 | T15, T30 | T15, T25 | T15, T30 | T15, T27, T30 | T15, T30 | T15, T30 |
| NFR | 20 | T16 | T16, T23 | T01–T16, T18–T31 | T13, T16, T25 | T13, T16, T28 | T16, T29 | — |
| DEM | 27 | T17, T31, D01 | T17, T31, D02 | T17, T31, D06 | T06, T17, D03, D04 | T14, T17, T31, D05 | — | — |

### Record one result per requirement

For each ID, record the exact test, configuration, build, inputs, expected and actual outcomes, sanitized evidence, reviewer and date. Record a defect or blocker and its next action for each non-pass. Preserve the initial decision after a rerun.

> **How to read the index**
>
> BND-04 maps to T12 and T25. Attach two observation IDs for the concurrent proof test. Require one success and one PROOF_REPLAY failure. An exact retry must show a single original event. Attach the outage case separately.

For D03 and D04 include the actual provider, operating mode and observed evidence. No live coverage is earned by a laboratory signature test.

## Standards and provider documentation

*Reading list · PDF page 30*

Open each linked title to inspect the source. Recheck each public profile before enabling it. Protocol drafts and provider behavior can change independently.

### Protocol and interoperability

**R1** · [IETF • RFC 9421, HTTP Message Signatures](https://www.rfc-editor.org/rfc/rfc9421.html)  
Study component selection, verification, replay considerations and test cases. Use a maintained implementation.

**R2** · [IETF • Web Bot Auth, draft-ietf-webbotauth-httpsig-protocol-01](https://datatracker.ietf.org/doc/html/draft-ietf-webbotauth-httpsig-protocol-01)  
Pinned Internet-Draft for signer identifiers, key discovery and multiple signatures. Record any provider-specific compatibility exceptions.

**R3** · [IETF • RFC 9530, Digest Fields](https://www.rfc-editor.org/rfc/rfc9530.html)  
Use Content-Digest when a signature must protect the content of a request.

### OpenAI

**R4** · [OpenAI • Help ensure cloud browser access to your site](https://developers.openai.com/commerce/agent-access)  
Check the exact signer header, public directory, supported infrastructure and process for requesting consistent signing.

**R5** · [OpenAI • Using cloud browser in ChatGPT](https://help.openai.com/en/articles/20001280-using-cloud-browser-in-chatgpt)  
Review account availability, task initiation and how to observe actual browsing.

### Google

**R6** · [Google • Allow Google-Agent traffic](https://developers.google.com/crawling/docs/crawlers-fetchers/allow-google-agent)  
Use the documented token, dedicated network and proxy guidance for this specific agent mode.

**R7** · [Google • Authenticating requests with Web Bot Auth](https://developers.google.com/crawling/docs/crawlers-fetchers/web-bot-auth)  
Read the experimental signing rules, label format, directory location and cache behavior.

**R8** · [Google • Dedicated agent prefix list](https://developers.google.com/static/crawling/ipranges/user-triggered-agents.json)  
Machine-readable address prefixes for the network check. Fetch from the approved source under the profile’s freshness policy.

**R9** · [Google • Gemini in Chrome and auto browse](https://support.google.com/gemini/answer/16821166?hl=en)  
Distinguish a local task from a remote session when preparing a live demonstration. Confirm the actual mode from the received evidence.

**R10** · [Google • Verifying requests from Google crawlers and fetchers](https://developers.google.com/crawling/docs/crawlers-fetchers/verify-google-requests)  
Useful background on reverse and forward DNS. Use only verification methods documented for the specific profile.

## Implementation and product references

*Reading list · PDF page 31*

Use these sources to review security controls, test interoperability and inspect how comparable products explain their results. Vendor examples do not determine the acceptance rules.

### Security and API design

**R11** · [OWASP • Server-side request forgery prevention](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html)  
Review origin restrictions, destination validation and handling of redirects before building remote metadata retrieval.

**R12** · [OWASP • Logging guidance](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html)  
Use the data exclusion and integrity sections to review stored evidence and diagnostics.

**R13** · [Castle • AI agent identification](https://castle.io/docs/ai-agent-identification)  
Inspect the agent object and identification methods. Ask what an application can infer when no agent object is returned.

**R14** · [Fingerprint • Smart Signals reference](https://docs.fingerprint.com/docs/smart-signals-reference)  
Study bot_info, especially examples that show a recognizable product and unknown identity in the same result.

**R15** · [Cloudflare • Web Bot Auth libraries and examples](https://github.com/cloudflare/web-bot-auth)  
Compare the pinned protocol support and independent signing examples. If the verifier uses this library, choose a separate implementation for the cross-check.

### Product workflows to study

**R16** · [SEON • Know Your Agent](https://docs.seon.io/knowledge-base/device-intelligence/know-your-agent-kya-ai-agent-identify)  
Compare provider verification, classification and decisions about user checks. Keep those responsibilities separate.

**R17** · [WebDecoy • Agent Identity](https://webdecoy.com/product/agent-identity/)  
Review how network and signature evidence are explained. Use the stricter contradiction criteria on page 11 when deciding whether to raise a finding.

**R18** · [WebDecoy • Node.js SDK](https://docs.webdecoy.com/sdk-plugins/node-sdk/)  
Inspect the developer integration, approved directories and local verification flow. Compare how failures are presented to a developer.

**R19** · [Verisoul • Agent Atlas](https://www.verisoul.ai/agents)  
Explore agent names, categories and modes as discovery material. A directory listing cannot establish live support.

**R20** · [Verisoul • Predict User API example](https://docs.verisoul.ai/api-reference/v1/predict/user)  
Look at how provider name, method and signal families are returned. Distinguish recognition from a verified operator.

Sources reviewed 22 December 2026. Check current provider behavior again before enabling a new profile or changing an existing trust source.
