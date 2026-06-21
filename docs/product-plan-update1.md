# Fieldmemo Product Plan Update 1: Vertical Deployment Memory Graph

## Summary

Fieldmemo should be a local-first vertical memory layer for FDE deployments.

Positioning update: the adoption wedge should lead with current-deployment preflight and next-meeting value. The memory graph remains the durable product core, but it should be introduced after the FDE sees concrete risks, missing evidence, and questions they can use in the next customer conversation. See `docs/product-plan-update2.md` for the preflight-first roadmap.

The product turns scattered deployment traces from Slack, Teams, Linear, Notion, docs, tickets, calls, and notes into approved, cited memory cards. Those cards cluster into cross-customer patterns that product, sales, and future FDEs can reuse before the next deployment.

The core is not a static brief generator. Briefs are one output. The core is a deployment learning system.

## Positioning

Fieldmemo is local-first deployment memory for Forward Deployed Engineers.

It helps teams answer:

- What keeps repeating across deployments?
- What product gaps have real field evidence?
- What integration risks should sales and FDEs catch before kickoff?
- What operator workarounds reveal the real workflow?
- What should a future FDE know before starting a similar deployment?

One-line product definition:

> Fieldmemo turns scattered deployment traces into shared, cited memory of what repeats across customers, so product, sales, and future FDEs can reuse patterns, spot product gaps, and avoid rediscovering the same deployment risks.

## Why This Is Vertical Memory

Generic memory stores and retrieves context.

Fieldmemo absorbs domain learning.

Generic memory building blocks:

```text
Source
-> Chunk
-> Embedding
-> Metadata
-> Entity mention
-> Retrieval
-> Prompt context
```

Fieldmemo building blocks:

```text
SourceTrace
-> Evidence
-> Domain entity
-> MemoryCandidate
-> FDE approval
-> MemoryCard
-> PatternCluster
-> WorkflowOutput
```

Generic memory asks:

```text
What text is relevant?
```

Fieldmemo asks:

```text
What field lesson does this evidence prove?
Where else has it happened?
Who should act on it?
When should it be reused?
Is it approved truth or noisy candidate?
```

## Difference From Supermemory

Supermemory is general memory infrastructure for agents. It ingests many sources, extracts useful information, builds memory/context, and retrieves relevant memories later.

Fieldmemo is a vertical deployment learning system.

The shared primitives may look similar:

- connectors
- extraction
- embeddings
- graph links
- retrieval
- citations

The product behavior is different:

- Supermemory remembers broadly.
- Fieldmemo remembers FDE deployment lessons.
- Supermemory helps an agent recall context.
- Fieldmemo helps an organization absorb field learning.
- Supermemory returns relevant memory.
- Fieldmemo produces preflight risks, product-gap evidence, sales scoping questions, and reusable deployment patterns.

Fieldmemo IP is not "graph memory" itself. Fieldmemo IP is the FDE taxonomy, review workflow, recurrence detection, and deployment-specific actions.

## Difference From Claude Skills

Claude Skills are procedures and prompt/tool bundles inside Claude. They help Claude do a task better.

Fieldmemo is durable shared memory outside any one chat.

Claude Skill flow:

```text
Open Claude
Run skill
Connect tools
Summarize or reason in chat
Maybe save output to a file
```

Fieldmemo flow:

```text
Sync deployment traces
Extract memory candidates
Review and approve
Store typed memory cards
Cluster repeats across customers
Retrieve before next deployment
Route signals to product, sales, and FDE workflows
```

Claude Skills can be an interface to Fieldmemo later. They are not the memory system.

## Core Graph Primitives

### SourceTrace

Raw imported item from a tool.

Examples:

- Slack message
- Teams thread
- Linear issue
- Notion page
- Jira ticket
- Google Doc section
- Postman collection note
- customer call transcript
- FDE note

Fields:

```text
id
source_tool
source_url
customer
deployment
author
timestamp
raw_text
imported_at
```

### Evidence

Small cited snippet that supports a memory claim.

Fields:

```text
id
source_trace_id
quote
customer
timestamp
source_url
confidence
```

### Deployment

One customer deployment or implementation motion.

Fields:

```text
id
customer
segment
stage
systems
integrations
start_date
end_date
owner_fde
```

### Domain Entities

Typed objects extracted from traces.

Examples:

```text
Customer
System
Integration
Stakeholder
OperatorWorkflow
ProductArea
AccessPath
EvalMetric
```

Important FDE entities:

- sponsor
- champion
- operator
- IT partner
- integration owner
- product owner

### MemoryCandidate

A proposed field lesson, not trusted yet.

Fields:

```text
id
type
claim
evidence_ids
customer
deployment
entities
applies_when
severity
suggested_owner
confidence
status = candidate
created_at
```

### MemoryCard

Approved reusable field memory.

Fields:

```text
id
type
claim
evidence_ids
customers
deployments
entities
applies_when
severity
owner
status = approved | superseded | archived
approved_by
approved_at
last_seen_at
recurrence_count
```

### PatternCluster

A group of related memory cards that repeat across customers.

Fields:

```text
id
title
summary
memory_card_ids
customers
systems
segments
recurrence_count
first_seen_at
last_seen_at
recommended_actions
```

### WorkflowOutput

An artifact generated from approved memory.

Examples:

```text
preflight brief
product digest
sales scoping checklist
FDE onboarding packet
deployment brief
gap report
pattern report
```

## Memory Card Types

### integration_blocker

A system, access, API, data, auth, or IT issue that blocks deployment progress.

Example:

```text
Okta-to-NetSuite role mapping blocked pilot launch.
```

### deployment_risk

A repeated deployment failure mode that future FDEs should watch for.

Example:

```text
Healthcare customers with fragmented operator teams need workflow validation before eval.
```

### operator_workaround

A real-world behavior that reveals how work actually happens.

Example:

```text
Ops team exports CSV nightly even though ERP is supposed to be source of truth.
```

### product_gap

A missing product capability backed by field evidence.

Example:

```text
No role-mapping validator for SSO integrations causes repeated launch delays.
```

### reusable_pattern

A deployment tactic that worked and should be reused.

Example:

```text
Start with one end-to-end exception workflow before broad automation.
```

### eval_criterion

A measurable success condition needed before or during deployment.

Example:

```text
Pilot success should be measured by exception resolution time, not dashboard usage.
```

### sales_scoping_signal

A field lesson that sales should capture before contract or kickoff.

Example:

```text
Ask who owns SSO role mapping and whether they can join week one.
```

### customer_quirk

A customer-specific behavior that matters locally but may not be broad enough yet.

Example:

```text
Acme requires security review before sandbox access, even for read-only APIs.
```

## Graph Edges

Generic memory often uses edges like:

```text
mentions
similar_to
created_by
from_source
```

Fieldmemo needs edges with workflow consequences:

```text
evidence_for
blocks
caused_delay
owned_by
applies_when
repeated_in
mitigated_by
converted_to_product_gap
approved_by
superseded_by
```

Example:

```text
Evidence -> evidence_for -> MemoryCandidate
MemoryCard -> repeated_in -> Deployment
IntegrationBlocker -> owned_by -> IT partner
ProductGap -> converted_to_product_gap -> PatternCluster
PatternCluster -> used_in -> PreflightBrief
```

## Lifecycle

### 1. Sync After Deployment

Fieldmemo pulls traces from connected tools after or during deployment.

Initial OSS sources:

- local folders
- markdown/text/log files
- Slack export/API
- Linear
- GitHub
- Notion

Later sources:

- Teams
- Google Docs
- Jira
- Salesforce/HubSpot
- Gong/Zoom transcripts
- Postman

### 2. Extract Candidates

LLM or heuristic extraction turns raw traces into `MemoryCandidate` objects.

The extractor should look for:

- blockers
- hidden operator workflows
- integration risks
- unclear eval criteria
- access and IT partner dependencies
- product gaps
- reusable deployment tactics
- sales scoping misses

### 3. FDE Review

Nothing becomes shared truth automatically.

FDE sees candidates:

```text
approve
edit
reject
merge
mark private
```

Approval protects trust. Field truth needs citations.

### 4. Store Approved Memory

Approved candidates become `MemoryCard` records.

Canonical local storage should be human-readable:

```text
memory/cards/{id}.json
memory/cards/{id}.md
```

SQLite/FTS can be a cache, not the only source of truth.

### 5. Cluster Repeats

New cards are compared to old cards.

If related lessons repeat across customers, Fieldmemo creates or updates a `PatternCluster`.

Example:

```text
NetSuite SSO mapping blocked 4 deployments.
```

### 6. Generate Workflow Outputs

Approved memory powers:

- `preflight`: what to know before a similar deployment
- `product-digest`: repeated gaps with cited evidence
- `sales-risks`: scoping questions and red flags
- `brief`: current customer deployment brief
- `patterns`: reusable implementation tactics
- `gaps`: product-gap backlog with recurrence and evidence

## CLI Direction

Existing commands can stay, but product center should shift.

Core commands:

```text
fieldmemo init
fieldmemo connect <source>
fieldmemo sync --deployment acme-q2
fieldmemo extract --deployment acme-q2
fieldmemo review
fieldmemo preflight --segment logistics --integration netsuite --system okta
fieldmemo product-digest --since 30d
fieldmemo sales-risks --integration netsuite
```

Support commands:

```text
fieldmemo brief --customer acme
fieldmemo patterns
fieldmemo gaps
fieldmemo chat --customer acme
fieldmemo serve
```

Brief remains useful, but it is an output from memory, not the product core.

## UX Direction

Main user flow:

```text
After deployment:
  sync -> extract -> review -> approve

Before deployment:
  describe new customer -> preflight -> cited risks/patterns/questions

For product:
  product-digest -> repeated gaps ranked by evidence and recurrence

For sales:
  sales-risks -> questions to ask before scope hardens
```

Review UI matters more than dashboard UI.

The wedge should be:

```text
"I found 11 field memories from this deployment. Approve the ones worth sharing."
```

Not:

```text
"Here is another analytics dashboard."
```

## Implementation Direction

Next implementation phase should refactor Fieldmemo around graph-backed memory cards.

Priority order:

1. Add memory card schema and local store.
2. Add candidate extraction from existing normalized sources.
3. Add review command for approve/edit/reject.
4. Add recurrence clustering across customers.
5. Add preflight command for before-deployment retrieval.
6. Add product digest and sales risk outputs.
7. Keep customer brief generation as one artifact built from approved memory plus current traces.

Minimum useful OSS version:

```text
sync local/Slack/Linear/Notion traces
extract candidate memory cards
approve cards locally
show repeated patterns across customers
generate preflight markdown with citations
```

## Open Source Boundary

Open source forever:

- CLI
- local ingestion
- memory schemas
- extraction prompts
- review workflow
- local graph/card store
- preflight generation
- product/sales digest generation
- sample deployment traces

Paid later:

- hosted sync
- OAuth connectors
- team permissions
- cross-org analytics
- SSO/SOC2
- managed retention policies
- multi-team approval workflows

## Success Criteria

An individual FDE should be able to:

```text
npm install -g fieldmemo
fieldmemo init
fieldmemo connect slack --customer acme ...
fieldmemo sync --deployment acme-q2
fieldmemo extract --deployment acme-q2
fieldmemo review
fieldmemo preflight --integration netsuite --segment logistics
```

And get:

- cited prior deployment risks
- repeated product gaps
- sales scoping questions
- reusable implementation patterns
- operator workflow warnings

The product wins if FDEs log less but the organization learns more.
