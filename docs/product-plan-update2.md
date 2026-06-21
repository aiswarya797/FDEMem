# Fieldmemo Product Plan Update 2: Preflight-First Adoption

Created: 2026-06-21

## Summary

Fieldmemo should win adoption by helping an FDE avoid the next deployment surprise.

The durable product remains deployment memory. The first user-facing value should be a current-deployment preflight: risks, missing evidence, sales assumptions, operator workflow gaps, product gaps, and next questions for the upcoming customer conversation.

One-line positioning:

> Fieldmemo is deployment preflight and memory for FDE teams.

## Wedge Positioning

The old mental model was "build an approved memory graph, then use it later."

The sharper wedge is:

```text
scattered deployment traces
-> current-deployment preflight
-> artifact-relevant review
-> approved lessons
-> cross-customer memory
```

This makes the first session useful even before the organization has a large memory base.

Fieldmemo should answer these questions first:

- What could derail this deployment?
- What evidence is missing before kickoff or the next meeting?
- What did sales assume that delivery should verify?
- Who owns access, data, workflow truth, and eval criteria?
- What product gaps have evidence?
- What should the FDE ask next?

Memory is the compounding benefit. Preflight is the adoption wedge.

## Memory Maturity Levels

Fieldmemo should not call every approved claim a pattern.

### Local Lesson

A cited claim that is useful for one customer, deployment, or account context.

Use for customer quirks, one-off access constraints, local stakeholder facts, and current-deployment risks.

### Candidate Pattern

A recurring lesson seen in two or more related cards, deployments, systems, or segments, but not yet approved as broad guidance.

Use when the signal is repeating but still needs applicability boundaries.

### Confirmed Pattern

A repeated lesson approved as reusable guidance across customers or deployments.

Use only when recurrence, evidence, and reviewer judgment support reuse.

## Artifact-Gated Review

Review should happen where the claim changes an output.

Instead of asking the FDE to process a general candidate queue, Fieldmemo should show the claims used by the current artifact:

```text
fieldmemo preflight acme
fieldmemo review acme --for preflight

fieldmemo product-digest --since 30d
fieldmemo review --for product-digest

fieldmemo sales-risks acme
fieldmemo review acme --for sales-risks
```

The FDE should be able to approve, edit, reject, or mark a claim local-only.

Preflight can cite raw evidence before approval. Durable memory requires review. `--approve-all` should remain available for disposable demos and automation, not as the happy path for trusted team memory.

## Enterprise Trust Primitives

Enterprise FDE teams need trust controls before they will let deployment memory influence customer, product, or sales decisions.

Required primitives:

- customer and deployment boundaries by default
- source permissions tracked with imported evidence
- redaction before persistence and before LLM context
- approval audit with reviewer, reason, scope, and timestamp
- local-only memory for claims that should not become reusable patterns
- cross-customer anonymization for pattern output
- stale, superseded, and conflicting memory states
- export and backup verification for evidence and citations

Local-first does not remove the need for governance. It makes the trust boundary easier to explain.

## Updated Roadmap

### Phase 1: First-Run Value

- README and demo lead with preflight.
- Preflight shows top risks, missing evidence, and next questions.
- Review is scoped to claims used by the selected artifact.
- Candidate extraction favors fewer, clearer, evidence-backed claims.
- Recurrence-1 items are called lessons, not patterns.

### Phase 2: Workflow Fit

- Add changed-since-last-sync output.
- Add copy-ready handoff blocks for Slack, Linear, GitHub, and Notion.
- Make the browser UI a deployment notebook with chat as a secondary surface.
- Surface resolved blockers, stale evidence, and conflicts inside artifacts.

Implemented behavior:

- `fieldmemo changes` renders blockers, decisions, open questions, product gaps, mitigations, and an explicit no-op state after duplicate syncs.
- Preflight, changes, product digest, sales risks, and deterministic briefs include copy-ready handoff blocks.
- `fieldmemo serve` opens a deployment notebook with preflight, changes, questions, candidate review controls, approved lessons, product gaps, sales risks, and chat.
- Approved memory can mature to `pattern_candidate` or `confirmed_pattern`; old high-risk memory can become `stale`; resolved evidence can mark older blockers `superseded`.

### Phase 3: Enterprise Confidence

- Add redaction hooks and permission-bound retrieval.
- Add team review roles for FDE, product, sales, and admin.
- Add export and backup verification.
- Add anonymized cross-customer pattern rendering.

Implemented behavior:

- Source text is redacted before storage and again before LLM context packing.
- Source traces track permission scope.
- Retrieval denies cross-customer search by default.
- Review metadata captures reviewer, role, reason, scope, and revalidation date.
- Product-gap memory requires product/admin approval for the product digest by default.
- `fieldmemo export` and `fieldmemo backup verify` support portable review and citation integrity checks.
- Cross-customer pattern output hides customer names by default.

### Phase 4: Intelligence Layer

- Add vector search behind the existing retrieval interface.
- Add task-aware reranking for preflight, brief, product digest, sales risks, changes, patterns, and chat.
- Improve pattern scoring with recurrence, segment, severity, freshness, and reviewer confidence.
- Generate playbook recommendations only from confirmed patterns.

Implemented behavior:

- Local semantic expansion feeds the existing vector-search interface without requiring an embedding provider.
- Task-aware reranking weights memory differently for preflight, product digest, sales risks, changes, patterns, brief, and chat.
- Retrieval still falls back to SQLite FTS/BM25 and graph traversal, with citations preserved.

## Definition of Done

This update succeeds when a skeptical FDE can run the demo, see a useful preflight in under five minutes, and understand that approved memory is a trust layer behind the artifact rather than a new inbox to maintain.
