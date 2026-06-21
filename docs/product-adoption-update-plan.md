# Fieldmemo Product Adoption Update Plan

Created: 2026-06-21

## Executive Summary

Fieldmemo has the right thesis: FDE learning is scattered across Slack, tickets, docs, calls, notes, and customer-specific deployment traces. A durable memory layer can prevent teams from rediscovering the same integration risks, operator workarounds, product gaps, and sales scoping mistakes.

The current product shape is promising, but it is still too close to "knowledge management for FDEs." The adoption wedge should be sharper:

> Fieldmemo saves the FDE from the next expensive deployment surprise, then builds approved deployment memory as a side effect.

Memory is the moat. Current-deployment preflight is the wedge.

The product should lead with immediate leverage: before kickoff, before the next customer call, before scope hardens, and before a product gap is debated without field evidence. Cross-customer memory should appear naturally after repeated use, not as the first mental model the FDE must buy into.

## Current Repo Baseline

The repo already includes meaningful foundations:

- `README.md` positions Fieldmemo as local-first deployment memory and describes the trace -> candidate -> review -> card -> pattern pipeline.
- `docs/product-plan-update1.md` defines the vertical memory graph and distinguishes Fieldmemo from generic memory and Claude Skills.
- `docs/enterprise-memory-architecture.md` describes SQLite storage, source traces, chunks, evidence, memory candidates, memory cards, graph edges, clusters, retrieval, conflicts, and audit logs.
- `lib/cli.js` exposes the main FDE workflow: `onboard`, `sync`, `patterns`, `brief`, `preflight`, `product-digest`, `sales-risks`, `chat`, and `serve`.
- `lib/memory.js` implements candidate extraction, approval, cards, clusters, preflight, product digest, sales risks, and memory gaps.
- `lib/retrieval.js` implements keyword/BM25 retrieval over approved memory and chunks, with graph expansion hooks.
- `lib/connectors.js` supports folder, Slack, Linear, Notion, and GitHub sync.
- `tests/smoke.test.js` covers initialization, migration, graph conflict expansion, CLI smoke behavior, and incremental folder sync.

The product is not vaporware. The next updates should tighten the adoption path and trust model.

## Why an FDE May Not Use the Current Form

### 1. It Feels Like Another Place to Maintain

FDE communication already happens across Slack, Linear, Notion, GitHub, docs, CRM notes, customer calls, and private scratchpads. Fieldmemo currently asks the user to bring those into a local repo, review generated candidates, and then consult generated artifacts.

That is rational architecturally, but emotionally it can feel like a new inbox.

Required update: Fieldmemo should present itself as a pass-through layer over existing work, not a destination. It should produce concrete outputs the FDE already needs: preflight risks, next-meeting questions, kickoff briefs, product-gap evidence, sales discovery warnings, and changed-since-last-sync digests.

### 2. The First Payoff Is Too Indirect

The product currently explains memory cards and cross-customer patterns early. Those matter, but the first-time FDE user is usually thinking:

- What can derail this deployment?
- What do I need to ask before kickoff?
- Who actually owns access and workflow truth?
- What did sales assume that delivery should verify?
- What should I send product with evidence?

Required update: README and CLI flows should lead with "deployment preflight" and "next customer conversation," not "build memory."

### 3. Candidate Extraction Is Too Noisy

`lib/memory.js` currently extracts candidates by sentence and keyword match, with up to two candidate types per sentence. In the demo, four sample files can produce dozens of approved cards. Some are genuinely useful; others are ordinary facts promoted into durable memory.

Required update: candidate extraction needs stricter claim shaping, stronger type disambiguation, and a "why this matters" threshold before something becomes review-worthy.

### 4. Review Is Detached From the Moment of Use

The review flow asks the FDE to approve or reject candidate memory cards. That is a high-friction task unless it is attached to a concrete artifact.

Required update: review should happen inside useful flows:

- "Approve these 5 claims before generating the kickoff preflight."
- "Confirm these 3 product-gap claims before adding them to the product digest."
- "Mark these 2 sales scoping signals before sending the account team a question list."

### 5. Pattern Semantics Are Overclaimed

Current clustering can render recurrence-1 items under "Deployment Memory Patterns." A single customer lesson is useful, but an FDE will not call it a pattern until it has repeated across deployments, segments, systems, or customer types.

Required update: distinguish:

- `Local lesson`: one deployment, useful for current customer context.
- `Candidate pattern`: two or more similar lessons, not yet broad enough to operationalize.
- `Confirmed pattern`: repeated across customers or deployments with stable reuse guidance.

### 6. The Product Does Not Yet Close the Loop Back Into Existing Tools

FDEs do not just need a local answer. They need to send questions to sales, create product evidence, update a ticket, or prepare a customer note.

Required update: generated artifacts should include copy-ready outbound blocks and optional tool handoff. Examples:

- Linear issue draft for a product gap.
- Slack-ready sales scoping question list.
- Notion-ready kickoff brief.
- GitHub issue evidence block with citations.

### 7. Enterprise Trust Is Not Front-and-Center Enough

Fortune 500 deployments involve customer-sensitive data, permission boundaries, audit requirements, and internal politics around who can see what.

Required update: even while local-first, Fieldmemo needs visible governance primitives: redaction, customer boundary enforcement, evidence source permissions, approval audit, export controls, and cross-customer anonymization.

### 8. Chat Is Not the Primary Interface

The browser UI is currently a simple chat surface. Chat is useful, but the main FDE workflow is not "ask random questions." It is "what changed, what is risky, what is missing, who owns the next action?"

Required update: the primary UI should behave like a deployment command center or working notebook, not a generic chat page.

## Updated Product Positioning

### Current Positioning

Local-first vertical deployment memory for Forward Deployed Engineers.

### Recommended Positioning

Fieldmemo turns scattered deployment traces into preflight risks, next-meeting questions, and cited field lessons, so FDEs avoid repeat deployment surprises and teams compound what the field learns.

### One-Line Version

Fieldmemo is deployment preflight and memory for FDE teams.

### Wedge Statement

Before your next customer call, Fieldmemo tells you what is blocked, what is missing, what sales assumed, what operators actually do, and which claims have evidence.

## Product Principles

1. Do not create another inbox.
2. Lead with the next FDE action.
3. Make missing evidence visible and actionable.
4. Treat operator reality as more important than sponsor summary.
5. Require citations before durable memory.
6. Do not call something a pattern until it repeats.
7. Keep raw evidence immutable.
8. Make review happen in context.
9. Route field learning to product and sales with evidence.
10. Preserve customer boundaries by default.

## Target Workflows

### Workflow 1: Kickoff Preflight

Goal: help the FDE avoid scope and access surprises before or immediately after kickoff.

Input:

- Customer notes
- Sales handoff
- Slack thread
- Linear/GitHub issues
- Notion docs
- Local call notes

Output:

- Top deployment risks
- Missing owner/access/system evidence
- Sales assumptions to verify
- Operator workflow gaps
- Suggested first end-to-end slice
- Eval criteria gaps
- Copy-ready customer or internal questions

Command shape:

```bash
fieldmemo preflight acme
fieldmemo preflight acme --stage kickoff
fieldmemo preflight acme --format brief
```

Success condition:

An FDE can run this before a customer meeting and immediately find the top questions to ask.

### Workflow 2: After-Meeting Sync

Goal: turn fresh traces into a small, high-signal set of changed facts and decisions.

Output:

- What changed since last sync
- New blockers
- Resolved blockers
- New decisions
- New open questions
- Candidate product gaps
- Claims needing review

Command shape:

```bash
fieldmemo sync acme
fieldmemo changes acme
fieldmemo review acme --for changes
```

Success condition:

The FDE sees the delta, not another full brief.

### Workflow 3: Product Evidence Digest

Goal: help product teams trust field signals without drowning in anecdotes.

Output:

- Product gaps grouped by product area
- Evidence count and customer count
- Example quotes
- Severity and deployment impact
- Reuse or platform primitive recommendation
- Confidence and unresolved caveats

Command shape:

```bash
fieldmemo product-digest --since 30d
fieldmemo product-digest --product-area integrations
```

Success condition:

Product can see whether a gap is one-off, repeating, or strategically important.

### Workflow 4: Sales Scoping Loop

Goal: prevent delivery surprises caused by sales assumptions.

Output:

- Questions sales should ask before contract
- Known risky systems and integration shapes
- Past delivery assumptions that failed
- Customer-specific unknowns that should block scope confidence

Command shape:

```bash
fieldmemo sales-risks --integration netsuite
fieldmemo sales-risks acme --copy slack
```

Success condition:

Sales and FDEs get shared, evidence-backed scoping questions before scope hardens.

### Workflow 5: Cross-Customer Memory

Goal: compound deployment learning across customers.

Output:

- Confirmed patterns only when recurrence threshold is met
- Similar deployments and evidence
- Applicability boundaries
- Playbook recommendations
- Contradictions and stale memories

Command shape:

```bash
fieldmemo patterns
fieldmemo patterns --confirmed
fieldmemo lessons acme
```

Success condition:

The team can distinguish local facts, candidate lessons, and reusable deployment patterns.

## Prioritized Update Roadmap

## P0: Make the First Run Useful

### Update 1: Reposition README Around Preflight

Files:

- `README.md`
- `docs/product-plan-update1.md`
- New `docs/product-plan-update2.md`

Changes:

- Lead with preflight and next-meeting value.
- Move memory graph details lower in the README.
- Replace "Five-minute demo" prompts with a guided "before kickoff" scenario.
- Show the first artifact before explaining storage internals.

Acceptance criteria:

- A new user can understand the immediate job-to-be-done in 30 seconds.
- The README answers "what do I get today?" before "how does memory work?"
- The demo path produces a useful preflight without requiring `--approve-all`.

### Update 2: Add a Current-Deployment Preflight Scorecard

Files:

- `lib/memory.js`
- `lib/synthesis.js`
- `lib/retrieval.js`
- `lib/cli.js`
- `tests/smoke.test.js`

Changes:

- Add a structured preflight output with readiness categories:
  - Blocked
  - Risky
  - Missing evidence
  - Ready enough
- Score core deployment surfaces:
  - Outcome and done definition
  - Stakeholders and operators
  - Systems, data, and access
  - Integration risks
  - First end-to-end slice
  - Eval criteria and feedback loop
- Include cited evidence, confidence, and next action for each section.

Acceptance criteria:

- `fieldmemo preflight acme` produces top risks and missing evidence before full brief generation.
- Every risk has a source trace or is explicitly marked as missing evidence.
- Output is short enough to read before a customer call.

### Update 3: Replace Review Queue With Artifact-Gated Review

Files:

- `lib/cli.js`
- `lib/memory.js`
- `lib/synthesis.js`
- `tests/smoke.test.js`

Changes:

- Support review contexts:
  - `--for preflight`
  - `--for product-digest`
  - `--for sales-risks`
  - `--for changes`
- Show only candidates used by the artifact.
- Let the FDE approve, edit, reject, or mark "local only."
- Avoid asking the FDE to process every candidate before seeing value.

Acceptance criteria:

- A preflight can be generated with unapproved raw evidence, but durable memory requires approval.
- Review queue size for the demo drops from dozens of items to the handful that influence the chosen artifact.
- `--approve-all` is no longer the happy path in docs.

### Update 4: Tighten Candidate Extraction Quality

Files:

- `lib/memory.js`
- `lib/retrieval.js`
- `tests/smoke.test.js`

Changes:

- Add a "claim worthiness" gate before writing a candidate.
- Require each candidate to have:
  - A clear claim
  - A type
  - Evidence
  - Why it matters
  - Suggested action or owner
- Prevent the same sentence from becoming unrelated candidate types unless there is strong evidence for each type.
- Add low-confidence candidates to artifact context, not durable review by default.

Acceptance criteria:

- Stakeholder facts do not become integration blockers just because they mention firewall ownership.
- Eval guardrails do not become operator workarounds unless operator behavior is actually present.
- Demo candidate count becomes smaller and higher-signal.

## P1: Fix Memory Semantics

### Update 5: Split Lessons From Patterns

Files:

- `lib/memory.js`
- `lib/cli.js`
- `README.md`
- `tests/smoke.test.js`

Changes:

- Add three memory maturity levels:
  - Local lesson: one deployment/customer
  - Candidate pattern: repeated in two or more cards
  - Confirmed pattern: repeated across customers or deployments and approved as reusable
- Rename recurrence-1 pattern output to lessons.
- Keep `patterns` for repeated memory only.

Acceptance criteria:

- Recurrence-1 clusters are not rendered as "Deployment Memory Patterns."
- `fieldmemo lessons acme` shows current customer lessons.
- `fieldmemo patterns` defaults to repeated memories.

### Update 6: Add Memory Lifecycle States

Files:

- `lib/db.js`
- `lib/memory.js`
- `docs/enterprise-memory-architecture.md`
- `tests/smoke.test.js`

Changes:

- Extend memory lifecycle beyond `candidate`, `approved`, and `rejected`:
  - `candidate`
  - `local_only`
  - `approved`
  - `pattern_candidate`
  - `confirmed_pattern`
  - `stale`
  - `superseded`
  - `rejected`
- Add explicit promotion and demotion rules.
- Preserve audit history for state changes.

Acceptance criteria:

- A claim can be useful locally without becoming reusable memory.
- Stale and superseded memories remain visible in conflict/freshness sections.
- Confirmed patterns require recurrence and review.

### Update 7: Improve Conflict and Freshness Handling

Files:

- `lib/memory.js`
- `lib/retrieval.js`
- `lib/db.js`
- `tests/smoke.test.js`

Changes:

- Track "resolved blocker" as a first-class lifecycle event.
- Surface conflicts in preflight and product digest, not only chat retrieval.
- Show freshness by source timestamp, not just import time.
- Add "needs revalidation" for old high-risk memory.

Acceptance criteria:

- If API access was blocked and later approved, Fieldmemo shows the state transition.
- Preflight does not recommend stale blockers without warning.
- Retrieval answers include whether evidence is current, stale, or conflicting.

## P2: Make It Fit the FDE Workflow

### Update 8: Add Changed-Since-Last-Sync Output

Files:

- `lib/cli.js`
- `lib/connectors.js`
- `lib/store.js`
- `lib/db.js`
- `lib/memory.js`
- `tests/smoke.test.js`

Changes:

- Add a `changes` command.
- Use connector sync state and source timestamps to identify new or changed traces.
- Render new blockers, decisions, open questions, product gaps, and resolved items.

Acceptance criteria:

- `fieldmemo changes acme` shows deltas instead of a full re-summary.
- The output can drive a weekly deployment review.
- Duplicate syncs produce an empty or "no meaningful changes" result.

### Update 9: Add Copy-Ready Handoff Blocks

Files:

- `lib/synthesis.js`
- `lib/memory.js`
- `lib/cli.js`
- `tests/smoke.test.js`

Changes:

- Add copy-ready sections to outputs:
  - Slack update
  - Customer questions
  - Product issue draft
  - Sales scoping questions
  - Internal risk summary
- Keep citations in each block.

Acceptance criteria:

- An FDE can paste the output into Slack, Linear, GitHub, or Notion with minimal editing.
- Product-gap drafts include evidence and customer impact.
- Sales-risk drafts include concrete discovery questions.

### Update 10: Upgrade the Browser UI From Chat to Deployment Notebook

Files:

- `lib/server.js`
- `lib/synthesis.js`
- `lib/retrieval.js`
- `tests/smoke.test.js`

Changes:

- Replace single chat box as the primary screen with sections:
  - Preflight
  - Changes
  - Open questions
  - Candidate claims
  - Approved lessons
  - Product gaps
  - Sales risks
- Keep chat as a secondary interaction.
- Add approve/reject/edit controls for artifact-relevant claims.

Acceptance criteria:

- The first browser screen shows deployment state without requiring a question.
- An FDE can approve claims from the same screen where they see their impact.
- Chat remains available for exploratory questions.

## P3: Enterprise Readiness

### Update 11: Add Redaction and Permission Boundaries

Files:

- `lib/store.js`
- `lib/connectors.js`
- `lib/db.js`
- `lib/retrieval.js`
- `docs/enterprise-memory-architecture.md`
- `tests/smoke.test.js`

Changes:

- Add pre-persistence redaction hooks.
- Add pre-LLM-context redaction hooks.
- Track source permissions scope.
- Prevent cross-customer retrieval unless explicitly allowed.
- Add anonymized pattern rendering for cross-customer outputs.

Acceptance criteria:

- Sensitive traces can be imported with redaction before storage.
- Cross-customer pattern outputs can hide customer names while preserving evidence count and segment.
- Retrieval respects customer and deployment boundaries by default.

### Update 12: Add Team Review Roles and Audit

Files:

- `lib/db.js`
- `lib/memory.js`
- `lib/cli.js`
- `docs/enterprise-memory-architecture.md`
- `tests/smoke.test.js`

Changes:

- Distinguish reviewers:
  - FDE owner
  - Product reviewer
  - Sales reviewer
  - Admin
- Add review metadata:
  - Reviewer
  - Review reason
  - Scope of approval
  - Expiration or revalidation date
- Expand audit log coverage.

Acceptance criteria:

- Product-gap memory can require product approval before entering product digest.
- Sales scoping memory can be approved by a sales or FDE owner.
- Audit log can explain who approved a claim and why.

### Update 13: Add Export and Backup Verification

Files:

- `lib/cli.js`
- `lib/store.js`
- `lib/db.js`
- `README.md`
- `tests/smoke.test.js`

Changes:

- Add `fieldmemo export`.
- Add `fieldmemo backup verify`.
- Preserve SQLite as source of truth while keeping Markdown/JSON exports useful.

Acceptance criteria:

- A team can export local memory for review or migration.
- Backup verification detects missing source evidence and broken citations.
- Exported artifacts remain portable and readable.

## P4: Retrieval and Intelligence

### Update 14: Add Vector Search Behind Existing Interface

Files:

- `lib/retrieval.js`
- `lib/db.js`
- `lib/llm.js`
- `docs/enterprise-memory-architecture.md`
- `tests/smoke.test.js`

Changes:

- Add embedding jobs for chunks, evidence, and cards.
- Keep keyword/BM25 as baseline.
- Use vector results as additional candidates, not as the only retrieval path.
- Preserve deterministic retrieval tests for core flows.

Acceptance criteria:

- Semantic queries find relevant memories even when wording differs.
- Retrieval still works without an embedding provider.
- Citations always point to stored evidence.

### Update 15: Add Task-Aware Reranking

Files:

- `lib/retrieval.js`
- `lib/synthesis.js`
- `lib/memory.js`
- `tests/smoke.test.js`

Changes:

- Rerank differently for:
  - Preflight
  - Brief
  - Product digest
  - Sales risks
  - Chat
  - Changes
  - Patterns
- Include severity, recurrence, freshness, evidence count, and workflow relevance.

Acceptance criteria:

- Product digest favors product gaps and recurring operator workarounds.
- Sales risks favors assumptions, blockers, and eval commitments.
- Preflight favors current blockers, missing evidence, and owner/action gaps.

## Recommended Sequencing

### Phase 1: Wedge and Trust

Ship these first:

1. Reposition README around preflight.
2. Add preflight scorecard.
3. Add artifact-gated review.
4. Tighten candidate extraction.
5. Stop calling recurrence-1 memories patterns.

Reason:

This phase makes the product useful to a skeptical FDE in the first session.

### Phase 2: Workflow Fit

Ship next:

1. Changed-since-last-sync output.
2. Copy-ready handoff blocks.
3. Browser deployment notebook.
4. Better conflict/freshness handling.

Reason:

This phase makes Fieldmemo part of normal deployment rhythm.

### Phase 3: Enterprise Confidence

Ship after workflow fit:

1. Redaction hooks.
2. Permission boundaries.
3. Team review roles.
4. Export and backup verification.

Reason:

This phase prepares the product for real Fortune 500 environments.

### Phase 4: Intelligence Layer

Ship after trust and workflow:

1. Vector search.
2. Task-aware reranking.
3. Better pattern scoring.
4. Playbook generation from confirmed patterns.

Reason:

Intelligence is valuable only after users trust the memory and use the workflow.

## Metrics to Track

### Activation

- Time from install to useful preflight.
- Number of commands needed before first useful artifact.
- Percentage of demo users who run a second command after `demo`.

### FDE Utility

- Number of risks found before kickoff.
- Number of missing-evidence questions generated.
- Number of resolved blockers detected after sync.
- Number of copy-ready blocks used or exported.

### Review Quality

- Candidate approval rate.
- Candidate rejection reason distribution.
- Average review queue size by artifact.
- Percentage of approved memories with complete evidence, owner, action, and freshness.

### Memory Quality

- Local lessons promoted to candidate patterns.
- Candidate patterns promoted to confirmed patterns.
- Confirmed patterns reused in preflight.
- Stale or superseded memories detected before use.

### Organizational Impact

- Product gaps with multiple customer evidence.
- Sales scoping risks added before contract.
- Repeat integration blockers reduced over time.
- Deployment briefs or preflights shared with teams.

## Documentation Updates Needed

### README

Update the README order:

1. Immediate value: preflight and next-meeting questions.
2. Five-minute demo: show preflight output first.
3. Real workflow: `onboard`, `preflight`, `changes`, `review`, `brief`.
4. Memory model: explain after the wedge.
5. Connectors and local-first trust.

### Product Plan

Add `docs/product-plan-update2.md` covering:

- Wedge repositioning.
- Memory maturity levels.
- Artifact-gated review.
- Enterprise trust primitives.
- Updated roadmap.

### Enterprise Architecture

Update `docs/enterprise-memory-architecture.md` with:

- Redaction hooks.
- Permission-bound retrieval.
- Memory lifecycle states.
- Pattern maturity model.
- Task-aware retrieval modes.

## CLI Changes Needed

Recommended command surface:

```txt
fieldmemo onboard acme --path ./exports/acme
fieldmemo preflight acme
fieldmemo changes acme
fieldmemo review acme --for preflight
fieldmemo brief acme
fieldmemo lessons acme
fieldmemo patterns --confirmed
fieldmemo product-digest --since 30d
fieldmemo sales-risks --integration netsuite
fieldmemo export
```

Commands to de-emphasize in docs:

- `extract`
- raw `review`
- `--approve-all`
- generic `chat` as the main entry point

These should remain available for debugging and power users, but not define the happy path.

## Key Product Decisions

### Decision 1: Preflight Before Memory

Fieldmemo should sell the immediate artifact first and memory second.

Rationale:

FDEs adopt tools that improve the current deployment. Organizational memory is a compounding benefit, but it rarely motivates first use.

### Decision 2: Review in Context

Review should happen where the claim changes an artifact, not as a separate queue.

Rationale:

FDEs can judge a claim faster when they see why the product wants to use it.

### Decision 3: Recurrence Defines Patterns

A single deployment can create a lesson, but not a pattern.

Rationale:

Calling everything a pattern erodes trust. Pattern language should be reserved for repeated, reusable evidence.

### Decision 4: Trust Beats Recall

It is better to miss a weak memory candidate than to flood the FDE with noisy durable claims.

Rationale:

A memory product dies when users stop trusting the memory layer.

### Decision 5: Local-First Should Still Look Enterprise-Ready

The product can remain local-first while making redaction, audit, and permission boundaries visible.

Rationale:

Fortune 500 FDE teams will not wait until hosted deployment to ask about sensitive data and cross-customer leakage.

## Open Questions

1. Should Fieldmemo optimize first for individual FDE adoption or team lead adoption?
2. Should the first hosted product be team sync, connector OAuth, or cross-customer analytics?
3. Should product-gap approval require product owner review before appearing in official digests?
4. What recurrence threshold makes a confirmed pattern: two customers, three deployments, or reviewer judgment?
5. Should Fieldmemo push updates into Slack/Linear/Notion, or only generate copy-ready blocks in the OSS version?
6. How much LLM dependence is acceptable for the open-source MVP?
7. Which artifact should own the product's "aha": preflight scorecard, changed-since-sync digest, or product-gap evidence?

## Near-Term Definition of Done

The next product iteration is successful when:

- A new user can run the demo and get a useful kickoff preflight in under five minutes.
- The output clearly shows top risks, missing evidence, and next questions.
- Review is limited to claims used by that artifact.
- Recurrence-1 items are called lessons, not patterns.
- Every durable memory has evidence, owner/action metadata, confidence, freshness, and lifecycle state.
- README presents Fieldmemo as deployment preflight first and memory graph second.

## Bottom Line

Fieldmemo should not ask the FDE to become a knowledge curator.

It should behave like a senior deployment partner that reads the scattered traces, says "here is what will probably burn you next," and quietly turns the verified lessons into organizational memory.

