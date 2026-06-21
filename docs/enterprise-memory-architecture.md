# Fieldmemo Enterprise Memory Architecture

## Goal

Fieldmemo is an FDE-specific memory system. It preserves raw deployment evidence, extracts additive memory candidates, requires human approval before durable memory, and answers with provenance, confidence, freshness, conflicts, gaps, and recommended FDE action.

The system is not generic RAG. Retrieval is task-aware for deployment work: kickoff risk, first slice, integration ownership, operator reality, product gaps, eval criteria, and sales scoping signals.

## Architecture

```text
Connectors
  -> SourceTrace store
  -> Chunker
  -> Candidate extraction
  -> Deduplication and conflict detection
  -> FDE review
  -> Approved MemoryCard
  -> PatternCluster
  -> Hybrid retrieval and workflow artifacts
```

Core modules:

- `storage`: SQLite now, Postgres-compatible interfaces later.
- `ingestion`: local files, Slack, Linear, Notion, GitHub, future connectors.
- `chunking`: stable chunk IDs with source line and offset refs.
- `extraction`: schema-shaped candidate memories plus deterministic keyword fallback.
- `graph`: typed nodes and edges over source, evidence, candidate, card, entity, cluster, and artifact objects.
- `review`: approve, edit and approve, reject, merge, mark conflict, mark stale, assign owner.
- `retrieval`: customer/deployment filters, keyword/BM25, future vector search, graph expansion, reranking, citation packing.
- `conflict resolution`: contradiction and supersession are explicit edges, not overwrites.
- `artifact generation`: briefs, preflight reviews, product digests, sales risks, timelines.
- `evals`: deterministic tests for dedupe, citations, conflicts, and output provenance.

## SQLite Schema

Implemented in `.fieldmemo/fieldmemo.db`:

- `schema_migrations`: applied migration ledger.
- `source_traces`: immutable raw imported evidence with customer, deployment, tool, source path or URL, author, timestamp, imported time, permissions scope, hash, raw text, and metadata.
- `sync_state`: one idempotent cursor row per connector, with connector metadata such as folder file hashes and API cursors.
- `chunks`: stable parsed source spans with line refs, offsets, text, and hash.
- `evidence`: quote-level citation records tied to source traces and best-matching chunks.
- `memory_candidates`: proposed memory claims with type, entities, relationships, evidence, missing fields, confidence, freshness, status, and conflict metadata.
- `memory_cards`: approved memory with evidence, owner, severity, confidence, customers, deployments, recurrence, lifecycle status, conflicts, and version.
- `memory_card_versions`: auditable card snapshots.
- `graph_edges`: typed relationships such as `evidence_for`, `extracted_from`, `approved_as`, `applies_when`, `blocks`, `owned_by`, `repeated_in`, `contradicts`, and `supersedes`.
- `pattern_clusters`: recurring approved lessons across customers and deployments.
- `audit_log`: local action log for imports, candidate changes, and card writes.
- `chunk_fts` and `memory_fts`: SQLite FTS5 indexes for hybrid keyword retrieval.

## Migration Strategy

1. Keep existing CLI commands and Markdown/JSON artifacts stable.
2. On `fieldmemo init`, create `.fieldmemo/fieldmemo.db` and run schema migrations.
3. Import legacy `sources/{customer}/*.md` into `source_traces` once, preserving source IDs, metadata, body, and hashes.
4. Import legacy `memory/candidates/*.json`, `memory/cards/*.json`, and `memory/clusters/*.json` once.
5. Validate every approved legacy card against stored source traces before insert. Cards with missing evidence sources are skipped, warned, and recorded in `audit_log`.
6. Keep Markdown and JSON memory artifacts as exports. New writes also persist to SQLite.
7. Once SQLite exists and migration version 1 has run, reads do not fall back to JSON just because a query returns zero rows. This prevents stale legacy artifacts from reappearing.
8. Do not delete legacy artifacts. Raw evidence remains immutable and backup-friendly.
9. Later Postgres support should keep the same repository-facing storage functions and swap the adapter.

Migration markers:

- `.fieldmemo/migrated-sources-to-sqlite`
- `.fieldmemo/migrated-memory-to-sqlite`

## Incremental Sync

Connector state is stored in `sync_state` and remains secondary to content-hash duplicate protection.

- Folder: tracks per-file hash, mtime, and size; only changed/new files are parsed.
- Slack: uses the previous newest message timestamp as `oldest`.
- Linear: uses an `updatedAt` cursor/filter.
- GitHub: adds an `updated:>=cursor` search qualifier.
- Notion: records last-edited cursor metadata and filters returned pages client-side because the public search endpoint only supports limited filters.

`fieldmemo changes` reads pending change candidates through the same customer/deployment scope as other artifacts. When the most recent connector sync imported zero traces, the changes artifact renders an explicit "No meaningful changes since the last sync" state instead of re-summarizing old evidence. Passing `--all` forces a full pending-candidate changes view.

## Memory Lifecycle

Durable memory keeps local usefulness separate from reusable guidance:

- `candidate`: extracted claim awaiting review.
- `local_only`: useful for the current deployment but not approved as reusable memory.
- `approved`: cited memory approved for local reuse.
- `pattern_candidate`: repeated approved memory that needs applicability boundaries.
- `confirmed_pattern`: repeated cross-customer or cross-deployment memory promoted by recurrence and review.
- `stale`: high-risk memory whose evidence is old enough to require revalidation.
- `superseded`: older memory replaced by newer resolved evidence.
- `rejected`: reviewed and discarded.

Lifecycle transitions are auditable. Candidate writes, approvals, local-only decisions, card upserts, and card status changes are recorded in `audit_log`. Stale and superseded memories remain queryable so retrieval and artifacts can explain the conflict or freshness risk rather than quietly dropping history.

Review metadata is stored with candidates and cards:

- reviewer
- role: FDE, product, sales, or admin
- reason
- approval scope
- expiration or revalidation date

Product-gap memory can be approved as a local deployment lesson by an FDE, but it only enters product digests after product/admin approval unless the caller explicitly opts into unreviewed product signals.

## Redaction And Permissions

Source text is redacted before persistence for common sensitive shapes: email addresses, phone numbers, token-like secrets, bearer tokens, and card-like numbers. Source metadata records redaction status and redaction counts. LLM context packing runs a second redaction pass before sending text to a provider.

Every source trace records `permissions_scope`. Retrieval is customer/deployment scoped by default. Calls without a customer return an explicit boundary warning unless a cross-customer mode is requested. Cross-customer pattern outputs hide customer names by default while preserving customer count and evidence recurrence.

## Retrieval Plan

Current production slice:

- Apply customer/deployment filter first.
- Search approved memory cards and raw chunks with SQLite FTS5/BM25.
- Run through a retrieval interface with keyword search, local semantic expansion as the default vector candidate source, task-aware reranking, and graph expansion hooks.
- Traverse `graph_edges` one to two hops from matched memory cards, evidence, chunks, and source traces across `evidence_for`, `applies_when`, `owned_by`, `repeated_in`, `contradicts`, `supersedes`, `mitigated_by`, and `blocks`.
- Pull related approved cards and conflict targets into context; expose `graphExpandedCards` for debugging.
- Rank by severity, recurrence, freshness, and match score.
- Pack answer context with citations, conflict notes, missing information, recommended FDE action, and confidence.
- Include lifecycle state in retrieval output. Stale and superseded cards are downranked but still surfaced in freshness/conflict sections when relevant.
- Rerank differently by mode: preflight, brief, product digest, sales risks, changes, patterns, and chat.

Next increments:

- Replace local semantic expansion with embedding jobs for chunks, evidence, and cards when a provider is available.
- Add a hosted vector provider behind the existing retrieval interface.
- Deepen the task intent reranker per mode with learned feedback.
- Add retrieval cache keyed by tenant, customer, deployment, mode, query hash, and source high-water mark.

## Implementation Sequence

1. Land SQLite source/chunk/card/edge storage and migration.
2. Make ingestion idempotent by source hash and connector sync state.
3. Require valid source evidence before card approval.
4. Persist candidates, approved cards, edges, audit logs, and versions to SQLite.
5. Add deterministic conflict detection for newer contradictory evidence.
6. Add hybrid keyword retrieval and answer contract.
7. Expand tests for duplicate sync, citation integrity, conflict surfacing, and workflow outputs.
8. Add background rebuild commands for FTS, clusters, and future vector indexes.
9. Add redaction hooks before source persistence and before LLM context packing.
10. Add export/import and backup verification commands.

## Failure Modes

- Missing source evidence blocks approval.
- Duplicate sync skips source and memory duplication.
- Conflicting evidence creates explicit `contradicts` or `supersedes` metadata and graph edges.
- Retrieval with no approved card can still show raw trace chunks, but confidence is lower.
- Connector tokens are read from environment variables; token values are not stored.

## Current Limits

- Vector search is interface-ready but not active by default.
- Notion incremental sync is cursor-assisted rather than true server-side filtering.
- Conflict detection is deterministic and conservative; human review remains required for nuanced merges.
