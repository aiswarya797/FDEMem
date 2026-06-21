const fs = require("fs");
const path = require("path");
const { ensureDir, nowIso, sha256, shortHash, slugify, truncate } = require("./util");

let sqliteModule = null;
const APPROVED_MEMORY_STATUSES = ["approved", "pattern_candidate", "confirmed_pattern", "stale", "superseded"];

function loadSqlite() {
  if (sqliteModule) return sqliteModule;
  const originalEmitWarning = process.emitWarning;
  process.emitWarning = function emitWarningWithoutSqliteExperimentalNoise(warning, ...args) {
    const text = String(warning && warning.message ? warning.message : warning);
    if (text.includes("SQLite is an experimental feature")) return;
    return originalEmitWarning.call(process, warning, ...args);
  };
  try {
    sqliteModule = require("node:sqlite");
    return sqliteModule;
  } catch (error) {
    throw new Error(`SQLite storage requires Node.js with node:sqlite support. Current error: ${error.message}`);
  } finally {
    process.emitWarning = originalEmitWarning;
  }
}

function databasePath(root = process.cwd()) {
  return path.join(root, ".fieldmemo", "fieldmemo.db");
}

function hasDatabase(root = process.cwd()) {
  return fs.existsSync(databasePath(root));
}

function databaseReady(root = process.cwd()) {
  if (!hasDatabase(root)) return false;
  const { DatabaseSync } = loadSqlite();
  const db = new DatabaseSync(databasePath(root));
  try {
    const table = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'").get();
    if (!table) return false;
    const row = db.prepare("SELECT version FROM schema_migrations WHERE version = 1").get();
    return Boolean(row);
  } catch (_error) {
    return false;
  } finally {
    db.close();
  }
}

function withDatabase(root = process.cwd(), fn) {
  const { DatabaseSync } = loadSqlite();
  const file = databasePath(root);
  ensureDir(path.dirname(file));
  const db = new DatabaseSync(file);
  try {
    db.exec("PRAGMA foreign_keys = ON");
    db.exec("PRAGMA journal_mode = WAL");
    migrate(db);
    return fn(db);
  } finally {
    db.close();
  }
}

function initDatabase(root = process.cwd()) {
  return withDatabase(root, () => databasePath(root));
}

function migrate(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    )
  `);
  const applied = new Set(db.prepare("SELECT version FROM schema_migrations").all().map((row) => row.version));
  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) continue;
    db.exec("BEGIN");
    try {
      for (const statement of migration.statements) db.exec(statement);
      db.prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)").run(
        migration.version,
        migration.name,
        nowIso()
      );
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
}

const MIGRATIONS = [
  {
    version: 1,
    name: "enterprise_memory_core",
    statements: [
      `CREATE TABLE IF NOT EXISTS source_traces (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL DEFAULT 'local',
        customer TEXT NOT NULL,
        deployment TEXT,
        tool TEXT NOT NULL,
        title TEXT,
        source_url TEXT,
        source_path TEXT,
        author TEXT,
        source_timestamp TEXT,
        imported_at TEXT NOT NULL,
        permissions_scope TEXT NOT NULL DEFAULT 'local',
        content_hash TEXT NOT NULL UNIQUE,
        raw_text TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        redaction_status TEXT NOT NULL DEFAULT 'unredacted'
      )`,
      "CREATE INDEX IF NOT EXISTS source_traces_scope_idx ON source_traces (tenant_id, customer, deployment, tool)",
      `CREATE TABLE IF NOT EXISTS sync_state (
        connector_id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL DEFAULT 'local',
        customer TEXT NOT NULL,
        deployment TEXT,
        connector_type TEXT NOT NULL,
        cursor TEXT,
        last_hash TEXT,
        last_synced_at TEXT NOT NULL,
        imported_count INTEGER NOT NULL DEFAULT 0,
        skipped_count INTEGER NOT NULL DEFAULT 0,
        metadata_json TEXT NOT NULL DEFAULT '{}'
      )`,
      `CREATE TABLE IF NOT EXISTS chunks (
        id TEXT PRIMARY KEY,
        source_trace_id TEXT NOT NULL REFERENCES source_traces(id) ON DELETE CASCADE,
        ordinal INTEGER NOT NULL,
        start_line INTEGER NOT NULL,
        end_line INTEGER NOT NULL,
        start_offset INTEGER NOT NULL,
        end_offset INTEGER NOT NULL,
        text TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        UNIQUE (source_trace_id, ordinal)
      )`,
      "CREATE INDEX IF NOT EXISTS chunks_source_idx ON chunks (source_trace_id, ordinal)",
      `CREATE TABLE IF NOT EXISTS evidence (
        id TEXT PRIMARY KEY,
        source_trace_id TEXT NOT NULL REFERENCES source_traces(id) ON DELETE RESTRICT,
        chunk_id TEXT REFERENCES chunks(id) ON DELETE SET NULL,
        quote TEXT NOT NULL,
        start_line INTEGER,
        end_line INTEGER,
        source_url TEXT,
        source_path TEXT,
        created_at TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}'
      )`,
      "CREATE INDEX IF NOT EXISTS evidence_source_idx ON evidence (source_trace_id, chunk_id)",
      `CREATE TABLE IF NOT EXISTS memory_candidates (
        id TEXT PRIMARY KEY,
        fingerprint TEXT NOT NULL UNIQUE,
        type TEXT NOT NULL,
        claim TEXT NOT NULL,
        status TEXT NOT NULL,
        customer TEXT NOT NULL,
        deployment TEXT,
        severity TEXT,
        suggested_owner TEXT,
        owner TEXT,
        confidence REAL,
        freshness TEXT,
        entities_json TEXT NOT NULL DEFAULT '{}',
        relationships_json TEXT NOT NULL DEFAULT '[]',
        evidence_json TEXT NOT NULL DEFAULT '[]',
        evidence_ids_json TEXT NOT NULL DEFAULT '[]',
        applies_when_json TEXT NOT NULL DEFAULT '[]',
        missing_fields_json TEXT NOT NULL DEFAULT '[]',
        conflicts_json TEXT NOT NULL DEFAULT '[]',
        edges_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        reviewed_at TEXT,
        approved_at TEXT,
        approved_by TEXT,
        version INTEGER NOT NULL DEFAULT 1
      )`,
      "CREATE INDEX IF NOT EXISTS memory_candidates_scope_idx ON memory_candidates (customer, deployment, status, type)",
      `CREATE TABLE IF NOT EXISTS memory_cards (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        claim TEXT NOT NULL,
        status TEXT NOT NULL,
        owner TEXT,
        severity TEXT,
        confidence REAL,
        customers_json TEXT NOT NULL DEFAULT '[]',
        deployments_json TEXT NOT NULL DEFAULT '[]',
        entities_json TEXT NOT NULL DEFAULT '{}',
        applies_when_json TEXT NOT NULL DEFAULT '[]',
        evidence_json TEXT NOT NULL DEFAULT '[]',
        evidence_ids_json TEXT NOT NULL DEFAULT '[]',
        conflicts_json TEXT NOT NULL DEFAULT '[]',
        recurrence_count INTEGER NOT NULL DEFAULT 1,
        pattern_cluster_id TEXT,
        approved_by TEXT,
        approved_at TEXT NOT NULL,
        last_seen_at TEXT,
        fingerprint TEXT,
        version INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL
      )`,
      "CREATE INDEX IF NOT EXISTS memory_cards_status_idx ON memory_cards (status, type)",
      `CREATE TABLE IF NOT EXISTS memory_card_versions (
        card_id TEXT NOT NULL REFERENCES memory_cards(id) ON DELETE CASCADE,
        version INTEGER NOT NULL,
        snapshot_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        actor TEXT,
        PRIMARY KEY (card_id, version)
      )`,
      `CREATE TABLE IF NOT EXISTS graph_edges (
        id TEXT PRIMARY KEY,
        from_node TEXT NOT NULL,
        edge_type TEXT NOT NULL,
        to_node TEXT NOT NULL,
        source_id TEXT,
        candidate_id TEXT,
        card_id TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      )`,
      "CREATE UNIQUE INDEX IF NOT EXISTS graph_edges_unique_idx ON graph_edges (from_node, edge_type, to_node)",
      "CREATE INDEX IF NOT EXISTS graph_edges_from_idx ON graph_edges (from_node, edge_type)",
      "CREATE INDEX IF NOT EXISTS graph_edges_to_idx ON graph_edges (to_node, edge_type)",
      `CREATE TABLE IF NOT EXISTS pattern_clusters (
        id TEXT PRIMARY KEY,
        cluster_key TEXT NOT NULL,
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        recurrence_count INTEGER NOT NULL,
        customers_json TEXT NOT NULL DEFAULT '[]',
        systems_json TEXT NOT NULL DEFAULT '[]',
        integrations_json TEXT NOT NULL DEFAULT '[]',
        memory_card_ids_json TEXT NOT NULL DEFAULT '[]',
        first_seen_at TEXT,
        last_seen_at TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        updated_at TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS audit_log (
        id TEXT PRIMARY KEY,
        actor TEXT,
        action TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}'
      )`,
      `CREATE VIRTUAL TABLE IF NOT EXISTS chunk_fts USING fts5(
        chunk_id UNINDEXED,
        source_trace_id UNINDEXED,
        customer UNINDEXED,
        deployment UNINDEXED,
        tool UNINDEXED,
        title,
        text
      )`,
      `CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(
        card_id UNINDEXED,
        customer UNINDEXED,
        deployment UNINDEXED,
        type UNINDEXED,
        claim
      )`,
    ],
  },
  {
    version: 2,
    name: "candidate_review_context",
    statements: [
      "ALTER TABLE memory_candidates ADD COLUMN why_it_matters TEXT",
      "ALTER TABLE memory_candidates ADD COLUMN next_action TEXT",
    ],
  },
  {
    version: 3,
    name: "review_metadata",
    statements: [
      "ALTER TABLE memory_candidates ADD COLUMN review_metadata_json TEXT NOT NULL DEFAULT '{}'",
      "ALTER TABLE memory_cards ADD COLUMN review_metadata_json TEXT NOT NULL DEFAULT '{}'",
    ],
  },
  {
    version: 4,
    name: "card_scope_pairs",
    statements: ["ALTER TABLE memory_cards ADD COLUMN scopes_json TEXT NOT NULL DEFAULT '[]'"],
  },
];

function persistSourceTrace(trace, root = process.cwd()) {
  const normalized = normalizeSourceTrace(trace);
  return withDatabase(root, (db) => {
    db.exec("BEGIN");
    try {
      const insert = db.prepare(`
        INSERT OR IGNORE INTO source_traces (
          id, tenant_id, customer, deployment, tool, title, source_url, source_path, author,
          source_timestamp, imported_at, permissions_scope, content_hash, raw_text,
          metadata_json, redaction_status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const result = insert.run(
        normalized.id,
        normalized.tenantId,
        normalized.customer,
        normalized.deployment,
        normalized.tool,
        normalized.title,
        normalized.url,
        normalized.path,
        normalized.author,
        normalized.timestamp,
        normalized.importedAt,
        normalized.permissionsScope,
        normalized.hash,
        normalized.rawText,
        json(normalized.metadata),
        normalized.redactionStatus
      );
      const row = db.prepare("SELECT id, raw_text FROM source_traces WHERE content_hash = ?").get(normalized.hash);
      const sourceId = row ? row.id : normalized.id;
      const chunkCount = db.prepare("SELECT COUNT(*) AS count FROM chunks WHERE source_trace_id = ?").get(sourceId).count;
      if (!chunkCount) insertChunks(db, { ...normalized, id: sourceId, rawText: row ? row.raw_text : normalized.rawText });
      audit(db, {
        action: result.changes ? "source_trace.imported" : "source_trace.duplicate",
        entityType: "SourceTrace",
        entityId: sourceId,
        metadata: { customer: normalized.customer, tool: normalized.tool },
      });
      db.exec("COMMIT");
      return { inserted: result.changes > 0, sourceId };
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  });
}

function normalizeSourceTrace(trace) {
  const customer = slugify(trace.customer);
  if (!customer) throw new Error("source trace customer required");
  const rawText = String(trace.rawText || trace.text || "");
  const hash = trace.hash || trace.sha256 || sha256(`${customer}\n${trace.deployment || ""}\n${trace.tool || "local"}\n${trace.url || trace.title || ""}\n${rawText}`);
  return {
    id: trace.id || `S${shortHash(`${customer}:${trace.tool || "local"}:${trace.url || trace.title || ""}:${hash}`)}`,
    tenantId: trace.tenantId || "local",
    customer,
    deployment: trace.deployment ? slugify(trace.deployment) : null,
    tool: trace.tool || "local",
    title: trace.title || null,
    url: trace.url || null,
    path: trace.path || trace.file || null,
    author: trace.author || null,
    timestamp: trace.timestamp || null,
    importedAt: trace.importedAt || nowIso(),
    permissionsScope: trace.permissionsScope || "local",
    hash,
    rawText,
    metadata: trace.metadata || { tags: trace.tags || [] },
    redactionStatus: trace.redactionStatus || "unredacted",
  };
}

function insertChunks(db, source) {
  const chunks = buildChunks(source);
  const insert = db.prepare(`
    INSERT OR IGNORE INTO chunks (
      id, source_trace_id, ordinal, start_line, end_line, start_offset, end_offset,
      text, content_hash, metadata_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertFts = db.prepare(`
    INSERT INTO chunk_fts (chunk_id, source_trace_id, customer, deployment, tool, title, text)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  for (const chunk of chunks) {
    insert.run(
      chunk.id,
      source.id,
      chunk.ordinal,
      chunk.startLine,
      chunk.endLine,
      chunk.startOffset,
      chunk.endOffset,
      chunk.text,
      chunk.hash,
      json(chunk.metadata || {})
    );
    insertFts.run(chunk.id, source.id, source.customer, source.deployment || "", source.tool, source.title || "", chunk.text);
  }
}

function buildChunks(source) {
  const raw = String(source.rawText || "");
  const lines = raw.split(/\r?\n/);
  const chunks = [];
  let current = [];
  let startLine = 1;
  let startOffset = 0;
  let offset = 0;
  const flush = (endLine, endOffset) => {
    const text = current.join("\n").trim();
    if (!text) return;
    const ordinal = chunks.length;
    chunks.push({
      id: `K${shortHash(`${source.id}:${ordinal}:${text}`)}`,
      ordinal,
      startLine,
      endLine,
      startOffset,
      endOffset,
      text,
      hash: sha256(text),
      metadata: {},
    });
    current = [];
  };
  lines.forEach((line, index) => {
    const lineNo = index + 1;
    const lineStart = offset;
    const lineEnd = lineStart + line.length;
    offset = lineEnd + 1;
    if (!line.trim()) {
      flush(Math.max(startLine, lineNo - 1), lineStart);
      startLine = lineNo + 1;
      startOffset = offset;
      return;
    }
    if (!current.length) {
      startLine = lineNo;
      startOffset = lineStart;
    }
    current.push(line);
    if (current.join("\n").length >= 1600) {
      flush(lineNo, lineEnd);
      startLine = lineNo + 1;
      startOffset = offset;
    }
  });
  flush(lines.length, raw.length);
  if (!chunks.length && raw.trim()) {
    const text = raw.trim();
    chunks.push({
      id: `K${shortHash(`${source.id}:0:${text}`)}`,
      ordinal: 0,
      startLine: 1,
      endLine: lines.length,
      startOffset: 0,
      endOffset: raw.length,
      text,
      hash: sha256(text),
      metadata: {},
    });
  }
  return chunks;
}

function sourceHashesFromDatabase(root = process.cwd()) {
  if (!databaseReady(root)) return new Set();
  return withDatabase(root, (db) => new Set(db.prepare("SELECT content_hash FROM source_traces").all().map((row) => row.content_hash)));
}

function loadSourcesFromDatabase(customer = null, root = process.cwd()) {
  if (!databaseReady(root)) return [];
  return withDatabase(root, (db) => {
    const where = customer ? "WHERE customer = ?" : "";
    const rows = customer
      ? db.prepare(`SELECT * FROM source_traces ${where} ORDER BY imported_at, id`).all(slugify(customer))
      : db.prepare("SELECT * FROM source_traces ORDER BY imported_at, id").all();
    return rows.map(sourceRowToItem);
  });
}

function sourceRowToItem(row) {
  const metadata = parseJson(row.metadata_json, {});
  return {
    id: row.id,
    customer: row.customer,
    deployment: row.deployment,
    tool: row.tool,
    title: row.title,
    url: row.source_url,
    author: row.author,
    timestamp: row.source_timestamp,
    importedAt: row.imported_at,
    permissionsScope: row.permissions_scope,
    sha256: row.content_hash,
    file: row.source_path,
    tags: Array.isArray(metadata.tags) ? metadata.tags : [],
    body: row.raw_text,
  };
}

function recordSyncState(connection, counts = {}, root = process.cwd()) {
  const id = connection.id || shortHash(JSON.stringify(connection));
  const existing = getSyncState(connection, root);
  const metadata = {
    ...(existing ? existing.metadata : {}),
    path: connection.path,
    channel: connection.channel,
    repo: connection.repo,
    query: connection.query,
    ...(counts.metadata || {}),
  };
  return withDatabase(root, (db) => {
    db.prepare(`
      INSERT INTO sync_state (
        connector_id, tenant_id, customer, deployment, connector_type, cursor, last_hash,
        last_synced_at, imported_count, skipped_count, metadata_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(connector_id) DO UPDATE SET
        customer = excluded.customer,
        deployment = excluded.deployment,
        connector_type = excluded.connector_type,
        cursor = excluded.cursor,
        last_hash = excluded.last_hash,
        last_synced_at = excluded.last_synced_at,
        imported_count = excluded.imported_count,
        skipped_count = excluded.skipped_count,
        metadata_json = excluded.metadata_json
    `).run(
      id,
      connection.tenantId || "local",
      slugify(connection.customer),
      connection.deployment ? slugify(connection.deployment) : null,
      connection.type,
      counts.cursor || null,
      counts.lastHash || null,
      nowIso(),
      counts.imported || 0,
      counts.skipped || 0,
      json(metadata)
    );
  });
}

function getSyncState(connection, root = process.cwd()) {
  if (!databaseReady(root)) return null;
  const id = connection.id || shortHash(JSON.stringify(connection));
  return withDatabase(root, (db) => {
    const row = db.prepare("SELECT * FROM sync_state WHERE connector_id = ?").get(id);
    if (!row) return null;
    return {
      connectorId: row.connector_id,
      tenantId: row.tenant_id,
      customer: row.customer,
      deployment: row.deployment,
      connectorType: row.connector_type,
      cursor: row.cursor,
      lastHash: row.last_hash,
      lastSyncedAt: row.last_synced_at,
      importedCount: row.imported_count,
      skippedCount: row.skipped_count,
      metadata: parseJson(row.metadata_json, {}),
    };
  });
}

function upsertCandidate(candidate, root = process.cwd()) {
  return withDatabase(root, (db) => {
    db.exec("BEGIN");
    try {
      for (const evidence of candidate.evidence || []) upsertEvidenceInDb(db, evidence);
      db.prepare(`
        INSERT INTO memory_candidates (
          id, fingerprint, type, claim, status, customer, deployment, severity,
          suggested_owner, owner, confidence, freshness, entities_json, relationships_json,
          evidence_json, evidence_ids_json, applies_when_json, missing_fields_json,
          conflicts_json, edges_json, why_it_matters, next_action, review_metadata_json, created_at, reviewed_at, approved_at, approved_by, version
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          fingerprint = excluded.fingerprint,
          type = excluded.type,
          claim = excluded.claim,
          status = excluded.status,
          customer = excluded.customer,
          deployment = excluded.deployment,
          severity = excluded.severity,
          suggested_owner = excluded.suggested_owner,
          owner = excluded.owner,
          confidence = excluded.confidence,
          freshness = excluded.freshness,
          entities_json = excluded.entities_json,
          relationships_json = excluded.relationships_json,
          evidence_json = excluded.evidence_json,
          evidence_ids_json = excluded.evidence_ids_json,
          applies_when_json = excluded.applies_when_json,
          missing_fields_json = excluded.missing_fields_json,
          conflicts_json = excluded.conflicts_json,
          edges_json = excluded.edges_json,
          why_it_matters = excluded.why_it_matters,
          next_action = excluded.next_action,
          review_metadata_json = excluded.review_metadata_json,
          reviewed_at = excluded.reviewed_at,
          approved_at = excluded.approved_at,
          approved_by = excluded.approved_by,
          version = memory_candidates.version + 1
      `).run(
        candidate.id,
        candidate.fingerprint,
        candidate.type,
        candidate.claim,
        candidate.status,
        slugify(candidate.customer),
        candidate.deployment ? slugify(candidate.deployment) : null,
        candidate.severity || null,
        candidate.suggestedOwner || null,
        candidate.owner || null,
        candidate.confidence || null,
        candidate.freshness || null,
        json(candidate.entities || {}),
        json(candidate.relationships || []),
        json(candidate.evidence || []),
        json(candidate.evidenceIds || []),
        json(candidate.appliesWhen || []),
        json(candidate.missingFields || []),
        json(candidate.conflicts || []),
        json(candidate.edges || []),
        candidate.whyItMatters || null,
        candidate.nextAction || null,
        json(candidate.reviewMetadata || {}),
        candidate.createdAt || nowIso(),
        candidate.reviewedAt || null,
        candidate.approvedAt || null,
        candidate.approvedBy || null,
        candidate.version || 1
      );
      upsertEdgesInDb(db, candidate.edges || [], { candidateId: candidate.id });
      audit(db, {
        actor: candidate.approvedBy,
        action: `memory_candidate.${candidate.status}`,
        entityType: "MemoryCandidate",
        entityId: candidate.id,
        metadata: { type: candidate.type, customer: candidate.customer, review: candidate.reviewMetadata || {} },
      });
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  });
}

function upsertCard(card, root = process.cwd()) {
  assertCardEvidence(card, root);
  return withDatabase(root, (db) => {
    db.exec("BEGIN");
    try {
      for (const evidence of card.evidence || []) upsertEvidenceInDb(db, evidence);
      const existing = db.prepare("SELECT version, claim, status, evidence_json, conflicts_json FROM memory_cards WHERE id = ?").get(card.id);
      const changed =
        !existing ||
        existing.claim !== card.claim ||
        existing.evidence_json !== json(card.evidence || []) ||
        existing.conflicts_json !== json(card.conflicts || []);
      const version = changed ? (existing ? existing.version + 1 : card.version || 1) : existing.version;
      db.prepare(`
        INSERT INTO memory_cards (
          id, type, claim, status, owner, severity, confidence, customers_json,
          deployments_json, scopes_json, entities_json, applies_when_json, evidence_json,
          evidence_ids_json, conflicts_json, recurrence_count, pattern_cluster_id,
          approved_by, approved_at, last_seen_at, fingerprint, review_metadata_json, version, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          type = excluded.type,
          claim = excluded.claim,
          status = excluded.status,
          owner = excluded.owner,
          severity = excluded.severity,
          confidence = excluded.confidence,
          customers_json = excluded.customers_json,
          deployments_json = excluded.deployments_json,
          scopes_json = excluded.scopes_json,
          entities_json = excluded.entities_json,
          applies_when_json = excluded.applies_when_json,
          evidence_json = excluded.evidence_json,
          evidence_ids_json = excluded.evidence_ids_json,
          conflicts_json = excluded.conflicts_json,
          recurrence_count = excluded.recurrence_count,
          pattern_cluster_id = excluded.pattern_cluster_id,
          approved_by = excluded.approved_by,
          approved_at = excluded.approved_at,
          last_seen_at = excluded.last_seen_at,
          fingerprint = excluded.fingerprint,
          review_metadata_json = excluded.review_metadata_json,
          version = excluded.version,
          updated_at = excluded.updated_at
      `).run(
        card.id,
        card.type,
        card.claim,
        card.status || "approved",
        card.owner || null,
        card.severity || null,
        card.confidence || null,
        json(card.customers || []),
        json(card.deployments || []),
        json(card.scopes || inferDbScopes(card)),
        json(card.entities || {}),
        json(card.appliesWhen || []),
        json(card.evidence || []),
        json(card.evidenceIds || []),
        json(card.conflicts || []),
        card.recurrenceCount || 1,
        card.patternClusterId || null,
        card.approvedBy || null,
        card.approvedAt || nowIso(),
        card.lastSeenAt || null,
        card.fingerprint || null,
        json(card.reviewMetadata || {}),
        version,
        nowIso()
      );
      if (changed) {
        db.prepare(`
          INSERT OR REPLACE INTO memory_card_versions (card_id, version, snapshot_json, created_at, actor)
          VALUES (?, ?, ?, ?, ?)
        `).run(card.id, version, json({ ...card, version }), nowIso(), card.approvedBy || card.owner || "local-fde");
      }
      db.prepare("DELETE FROM memory_fts WHERE card_id = ?").run(card.id);
      const insertFts = db.prepare("INSERT INTO memory_fts (card_id, customer, deployment, type, claim) VALUES (?, ?, ?, ?, ?)");
      for (const scope of inferDbScopes(card)) insertFts.run(card.id, scope.customer || "", scope.deployment || "", card.type, card.claim);
      upsertEdgesInDb(db, card.edges || [], { cardId: card.id });
      for (const conflict of card.conflicts || []) {
        if (!conflict.targetId) continue;
        upsertEdgesInDb(
          db,
          [
            {
              from: `memory_card:${card.id}`,
              type: conflict.type || "contradicts",
              to: conflict.targetNode || `memory_card:${conflict.targetId}`,
              metadata: conflict,
            },
          ],
          { cardId: card.id }
        );
      }
      audit(db, {
        actor: card.approvedBy,
        action: "memory_card.upserted",
        entityType: "MemoryCard",
        entityId: card.id,
        metadata: { type: card.type, customers: card.customers || [], review: card.reviewMetadata || {} },
      });
      if (existing && existing.status !== (card.status || "approved")) {
        audit(db, {
          actor: card.approvedBy || card.owner,
          action: "memory_card.status_changed",
          entityType: "MemoryCard",
          entityId: card.id,
          metadata: { from: existing.status, to: card.status || "approved", type: card.type },
        });
      }
      db.exec("COMMIT");
      return { version, changed };
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  });
}

function upsertPatternCluster(cluster, root = process.cwd()) {
  return withDatabase(root, (db) => {
    db.prepare(`
      INSERT INTO pattern_clusters (
        id, cluster_key, type, title, summary, recurrence_count, customers_json,
        systems_json, integrations_json, memory_card_ids_json, first_seen_at,
        last_seen_at, metadata_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        cluster_key = excluded.cluster_key,
        type = excluded.type,
        title = excluded.title,
        summary = excluded.summary,
        recurrence_count = excluded.recurrence_count,
        customers_json = excluded.customers_json,
        systems_json = excluded.systems_json,
        integrations_json = excluded.integrations_json,
        memory_card_ids_json = excluded.memory_card_ids_json,
        first_seen_at = excluded.first_seen_at,
        last_seen_at = excluded.last_seen_at,
        metadata_json = excluded.metadata_json,
        updated_at = excluded.updated_at
    `).run(
      cluster.id,
      cluster.key || cluster.clusterKey || cluster.id,
      cluster.type || "reusable_pattern",
      cluster.title || cluster.id,
      cluster.summary || "",
      cluster.recurrenceCount || cluster.recurrence_count || 1,
      json(cluster.customers || []),
      json(cluster.systems || []),
      json(cluster.integrations || []),
      json(cluster.memoryCardIds || cluster.memory_card_ids || []),
      cluster.firstSeenAt || cluster.first_seen_at || null,
      cluster.lastSeenAt || cluster.last_seen_at || null,
      json({ recommendedActions: cluster.recommendedActions || [], maturity: cluster.maturity || null }),
      nowIso()
    );
    audit(db, {
      action: "pattern_cluster.migrated",
      entityType: "PatternCluster",
      entityId: cluster.id,
      metadata: { source: "legacy-json" },
    });
  });
}

function upsertEvidenceInDb(db, evidence) {
  if (!evidence.sourceTraceId) throw new Error(`evidence ${evidence.id || "unknown"} missing sourceTraceId`);
  const source = db.prepare("SELECT id FROM source_traces WHERE id = ?").get(evidence.sourceTraceId);
  if (!source) throw new Error(`evidence ${evidence.id || "unknown"} references missing source ${evidence.sourceTraceId}`);
  const chunk = findEvidenceChunk(db, evidence);
  db.prepare(`
    INSERT INTO evidence (
      id, source_trace_id, chunk_id, quote, start_line, end_line,
      source_url, source_path, created_at, metadata_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      source_trace_id = excluded.source_trace_id,
      chunk_id = excluded.chunk_id,
      quote = excluded.quote,
      start_line = excluded.start_line,
      end_line = excluded.end_line,
      source_url = excluded.source_url,
      source_path = excluded.source_path,
      metadata_json = excluded.metadata_json
  `).run(
    evidence.id,
    evidence.sourceTraceId,
    chunk ? chunk.id : null,
    evidence.quote,
    evidence.startLine || (chunk && chunk.start_line) || null,
    evidence.endLine || (chunk && chunk.end_line) || null,
    evidence.sourceUrl || null,
    evidence.sourceFile || null,
    nowIso(),
    json({
      customer: evidence.customer,
      deployment: evidence.deployment,
      timestamp: evidence.timestamp,
      tool: evidence.tool,
      title: evidence.title,
      confidence: evidence.confidence,
    })
  );
}

function findEvidenceChunk(db, evidence) {
  const quote = String(evidence.quote || "").replace(/\s+/g, " ").trim();
  const needle = quote.slice(0, 120);
  if (needle.length >= 20) {
    const exact = db
      .prepare("SELECT id, start_line, end_line, text FROM chunks WHERE source_trace_id = ? AND instr(text, ?) > 0 ORDER BY ordinal LIMIT 1")
      .get(evidence.sourceTraceId, needle);
    if (exact) return exact;
  }
  const chunks = db.prepare("SELECT id, start_line, end_line, text FROM chunks WHERE source_trace_id = ? ORDER BY ordinal").all(evidence.sourceTraceId);
  return chunks
    .map((chunk) => ({ chunk, score: overlapScore(quote, chunk.text) }))
    .sort((a, b) => b.score - a.score)[0]?.chunk;
}

function assertCardEvidence(card, root = process.cwd()) {
  if (!card.evidence || !card.evidence.length) throw new Error(`approved memory card ${card.id || "unknown"} needs evidence`);
  const missing = validateEvidenceSources(card.evidence, root);
  if (missing.length) throw new Error(`approved memory card ${card.id || "unknown"} has missing source evidence: ${missing.join(", ")}`);
}

function validateEvidenceSources(evidenceItems, root = process.cwd()) {
  if (!evidenceItems || !evidenceItems.length) return ["no-evidence"];
  return withDatabase(root, (db) => {
    const issues = [];
    for (const evidence of evidenceItems) {
      if (!evidence.sourceTraceId) {
        issues.push("missing-sourceTraceId");
        continue;
      }
      const source = db.prepare("SELECT id, raw_text FROM source_traces WHERE id = ?").get(evidence.sourceTraceId);
      if (!source) {
        issues.push(evidence.sourceTraceId);
        continue;
      }
      const quote = normalizeEvidenceQuote(evidence.quote);
      const sourceText = normalizeEvidenceQuote(source.raw_text);
      if (quote && quote.length >= 16 && !sourceText.includes(quote)) issues.push(`${evidence.sourceTraceId}:quote-missing`);
    }
    return issues;
  });
}

function normalizeEvidenceQuote(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function loadCandidatesFromDatabase(filter = {}, root = process.cwd()) {
  if (!databaseReady(root)) return [];
  return withDatabase(root, (db) => {
    const clauses = [];
    const args = [];
    if (filter.status) {
      clauses.push("status = ?");
      args.push(filter.status);
    }
    if (filter.type) {
      clauses.push("type = ?");
      args.push(filter.type);
    }
    if (filter.customer) {
      clauses.push("customer = ?");
      args.push(slugify(filter.customer));
    }
    if (filter.deployment) {
      clauses.push("deployment = ?");
      args.push(slugify(filter.deployment));
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    return db
      .prepare(`SELECT * FROM memory_candidates ${where} ORDER BY created_at, id`)
      .all(...args)
      .map(candidateRowToItem);
  });
}

function loadCardsFromDatabase(filter = {}, root = process.cwd()) {
  if (!databaseReady(root)) return [];
  return withDatabase(root, (db) => {
    const clauses = [];
    const args = [];
    if (filter.status === "approved") {
      clauses.push(`status IN (${APPROVED_MEMORY_STATUSES.map(() => "?").join(",")})`);
      args.push(...APPROVED_MEMORY_STATUSES);
    } else if (filter.status) {
      clauses.push("status = ?");
      args.push(filter.status);
    }
    if (filter.type) {
      clauses.push("type = ?");
      args.push(filter.type);
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    return db
      .prepare(`SELECT * FROM memory_cards ${where} ORDER BY updated_at, id`)
      .all(...args)
      .map(cardRowToItem)
      .filter((card) => cardMatchesFilter(card, filter));
  });
}

function loadCardsByIds(ids, root = process.cwd()) {
  const uniqueIds = unique(Array.from(ids || []).filter(Boolean));
  if (!uniqueIds.length || !databaseReady(root)) return [];
  return withDatabase(root, (db) => {
    const placeholders = uniqueIds.map(() => "?").join(", ");
    return db
      .prepare(`SELECT * FROM memory_cards WHERE id IN (${placeholders}) AND status IN (${APPROVED_MEMORY_STATUSES.map(() => "?").join(",")})`)
      .all(...uniqueIds, ...APPROVED_MEMORY_STATUSES)
      .map(cardRowToItem);
  });
}

function candidateRowToItem(row) {
  return {
    id: row.id,
    fingerprint: row.fingerprint,
    type: row.type,
    claim: row.claim,
    status: row.status,
    customer: row.customer,
    deployment: row.deployment,
    severity: row.severity,
    suggestedOwner: row.suggested_owner,
    owner: row.owner,
    confidence: row.confidence,
    freshness: row.freshness,
    entities: parseJson(row.entities_json, {}),
    relationships: parseJson(row.relationships_json, []),
    evidence: parseJson(row.evidence_json, []),
    evidenceIds: parseJson(row.evidence_ids_json, []),
    appliesWhen: parseJson(row.applies_when_json, []),
    missingFields: parseJson(row.missing_fields_json, []),
    conflicts: parseJson(row.conflicts_json, []),
    edges: parseJson(row.edges_json, []),
    whyItMatters: row.why_it_matters,
    nextAction: row.next_action,
    reviewMetadata: parseJson(row.review_metadata_json, {}),
    createdAt: row.created_at,
    reviewedAt: row.reviewed_at,
    approvedAt: row.approved_at,
    approvedBy: row.approved_by,
    version: row.version,
  };
}

function cardRowToItem(row) {
  return {
    id: row.id,
    type: row.type,
    claim: row.claim,
    status: row.status,
    owner: row.owner,
    severity: row.severity,
    confidence: row.confidence,
    customers: parseJson(row.customers_json, []),
    deployments: parseJson(row.deployments_json, []),
    scopes: parseJson(row.scopes_json, []),
    entities: parseJson(row.entities_json, {}),
    appliesWhen: parseJson(row.applies_when_json, []),
    evidence: parseJson(row.evidence_json, []),
    evidenceIds: parseJson(row.evidence_ids_json, []),
    conflicts: parseJson(row.conflicts_json, []),
    recurrenceCount: row.recurrence_count,
    patternClusterId: row.pattern_cluster_id,
    approvedBy: row.approved_by,
    approvedAt: row.approved_at,
    lastSeenAt: row.last_seen_at,
    fingerprint: row.fingerprint,
    reviewMetadata: parseJson(row.review_metadata_json, {}),
    version: row.version,
  };
}

function cardMatchesFilter(card, filter) {
  if (filter.customer) {
    const customer = slugify(filter.customer);
    const scopes = inferDbScopes(card);
    if (filter.deployment) {
      const deployment = slugify(filter.deployment);
      if (!scopes.some((scope) => scope.customer === customer && scope.deployment === deployment)) return false;
    } else if (!scopes.some((scope) => scope.customer === customer)) return false;
  }
  if (!filter.customer && filter.deployment) {
    const deployment = slugify(filter.deployment);
    if (!inferDbScopes(card).some((scope) => scope.deployment === deployment)) return false;
  }
  return true;
}

function inferDbScopes(card) {
  if (card.scopes?.length) {
    return uniqueBy(
      card.scopes.map((scope) => ({ customer: slugify(scope.customer), deployment: scope.deployment ? slugify(scope.deployment) : "" })).filter((scope) => scope.customer),
      (scope) => `${scope.customer}:${scope.deployment || ""}`
    );
  }
  const evidenceScopes = (card.evidence || [])
    .map((evidence) => ({
      customer: slugify(evidence.customer),
      deployment: evidence.deployment ? slugify(evidence.deployment) : "",
    }))
    .filter((scope) => scope.customer);
  if (evidenceScopes.length) return uniqueBy(evidenceScopes, (scope) => `${scope.customer}:${scope.deployment || ""}`);
  return (card.customers || []).map((customer) => ({ customer: slugify(customer), deployment: "" })).filter((scope) => scope.customer);
}

function replacePatternClusters(clusters, root = process.cwd()) {
  return withDatabase(root, (db) => {
    db.exec("BEGIN");
    try {
      db.prepare("DELETE FROM pattern_clusters").run();
      const insert = db.prepare(`
        INSERT INTO pattern_clusters (
          id, cluster_key, type, title, summary, recurrence_count, customers_json,
          systems_json, integrations_json, memory_card_ids_json, first_seen_at,
          last_seen_at, metadata_json, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const cluster of clusters) {
        insert.run(
          cluster.id,
          cluster.key,
          cluster.type,
          cluster.title,
          cluster.summary,
          cluster.recurrenceCount || 1,
          json(cluster.customers || []),
          json(cluster.systems || []),
          json(cluster.integrations || []),
          json(cluster.memoryCardIds || []),
          cluster.firstSeenAt || null,
          cluster.lastSeenAt || null,
          json({ recommendedActions: cluster.recommendedActions || [], maturity: cluster.maturity || null }),
          nowIso()
        );
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  });
}

function loadClustersFromDatabase(filter = {}, root = process.cwd()) {
  if (!databaseReady(root)) return [];
  return withDatabase(root, (db) =>
    db
      .prepare("SELECT * FROM pattern_clusters ORDER BY recurrence_count DESC, title")
      .all()
      .map((row) => ({
        id: row.id,
        key: row.cluster_key,
        type: row.type,
        title: row.title,
        summary: row.summary,
        recurrenceCount: row.recurrence_count,
        customers: parseJson(row.customers_json, []),
        systems: parseJson(row.systems_json, []),
        integrations: parseJson(row.integrations_json, []),
        memoryCardIds: parseJson(row.memory_card_ids_json, []),
        firstSeenAt: row.first_seen_at,
        lastSeenAt: row.last_seen_at,
        recommendedActions: parseJson(row.metadata_json, {}).recommendedActions || [],
        maturity: parseJson(row.metadata_json, {}).maturity || null,
      }))
      .filter((cluster) => {
        if (filter.type && cluster.type !== filter.type) return false;
        if (filter.customer && !cluster.customers.map(slugify).includes(slugify(filter.customer))) return false;
        return true;
      })
  );
}

function searchApprovedCards(query, filter = {}, root = process.cwd()) {
  if (!databaseReady(root)) return [];
  const fts = ftsQuery(query);
  if (!fts) return [];
  return withDatabase(root, (db) => {
    try {
      const rows = db
        .prepare(
          `SELECT memory_cards.*, bm25(memory_fts) AS rank
           FROM memory_fts
           JOIN memory_cards ON memory_cards.id = memory_fts.card_id
           WHERE memory_fts MATCH ?
             AND memory_cards.status IN (${APPROVED_MEMORY_STATUSES.map(() => "?").join(",")})
             AND (? = '' OR memory_fts.customer = ?)
             AND (? = '' OR memory_fts.deployment = ?)
           ORDER BY rank
           LIMIT ?`
        )
        .all(
          fts,
          ...APPROVED_MEMORY_STATUSES,
          filter.customer ? slugify(filter.customer) : "",
          filter.customer ? slugify(filter.customer) : "",
          filter.deployment ? slugify(filter.deployment) : "",
          filter.deployment ? slugify(filter.deployment) : "",
          Number(filter.limit || 20) * 3
        );
      return uniqueBy(rows.map((row) => ({ ...cardRowToItem(row), rank: row.rank })), "id").slice(0, Number(filter.limit || 20));
    } catch (_error) {
      return likeSearchCards(db, query, filter);
    }
  });
}

function searchChunks(query, filter = {}, root = process.cwd()) {
  if (!databaseReady(root)) return [];
  const fts = ftsQuery(query);
  if (!fts) return [];
  return withDatabase(root, (db) => {
    try {
      return db
        .prepare(
          `SELECT chunks.*, source_traces.customer, source_traces.deployment, source_traces.tool,
                  source_traces.title, source_traces.source_url, source_traces.source_timestamp, bm25(chunk_fts) AS rank
           FROM chunk_fts
           JOIN chunks ON chunks.id = chunk_fts.chunk_id
           JOIN source_traces ON source_traces.id = chunks.source_trace_id
           WHERE chunk_fts MATCH ?
             AND (? = '' OR chunk_fts.customer = ?)
             AND (? = '' OR chunk_fts.deployment = ?)
           ORDER BY rank
           LIMIT ?`
        )
        .all(
          fts,
          filter.customer ? slugify(filter.customer) : "",
          filter.customer ? slugify(filter.customer) : "",
          filter.deployment ? slugify(filter.deployment) : "",
          filter.deployment ? slugify(filter.deployment) : "",
          Number(filter.limit || 20)
        )
        .map(chunkRowToHit);
    } catch (_error) {
      return likeSearchChunks(db, query, filter);
    }
  });
}

function traverseGraph(startNodes, options = {}, root = process.cwd()) {
  if (!databaseReady(root)) return { nodes: [], edges: [], cardIds: [] };
  const allowed = new Set(
    options.edgeTypes || [
      "evidence_for",
      "applies_when",
      "owned_by",
      "repeated_in",
      "contradicts",
      "supersedes",
      "mitigated_by",
      "blocks",
      "approved_as",
      "extracted_from",
    ]
  );
  const maxHops = Number(options.maxHops || 2);
  const maxNodes = Number(options.maxNodes || 80);
  return withDatabase(root, (db) => {
    const seen = new Set((startNodes || []).filter(Boolean));
    let frontier = Array.from(seen);
    const edges = [];
    for (let hop = 0; hop < maxHops && frontier.length && seen.size < maxNodes; hop += 1) {
      const next = [];
      for (const node of frontier) {
        const rows = db
          .prepare(
            `SELECT * FROM graph_edges
             WHERE (from_node = ? OR to_node = ?)
               AND edge_type IN (${Array.from(allowed)
                 .map(() => "?")
                 .join(",")})
             ORDER BY created_at DESC
             LIMIT ?`
          )
          .all(node, node, ...Array.from(allowed), maxNodes);
        for (const row of rows) {
          const edge = edgeRowToItem(row);
          edges.push(edge);
          for (const value of [edge.from, edge.to]) {
            if (seen.has(value) || seen.size >= maxNodes) continue;
            seen.add(value);
            next.push(value);
          }
        }
      }
      frontier = next;
    }
    const cardIds = Array.from(seen)
      .filter((node) => node.startsWith("memory_card:"))
      .map((node) => node.replace("memory_card:", ""));
    return { nodes: Array.from(seen), edges: uniqueBy(edges, "id"), cardIds };
  });
}

function edgeRowToItem(row) {
  return {
    id: row.id,
    from: row.from_node,
    type: row.edge_type,
    to: row.to_node,
    sourceId: row.source_id,
    candidateId: row.candidate_id,
    cardId: row.card_id,
    metadata: parseJson(row.metadata_json, {}),
    createdAt: row.created_at,
  };
}

function likeSearchCards(db, query, filter) {
  const terms = queryTerms(query);
  if (!terms.length) return [];
  const like = `%${terms[0]}%`;
  return db
    .prepare(
      `SELECT * FROM memory_cards
       WHERE status IN (${APPROVED_MEMORY_STATUSES.map(() => "?").join(",")}) AND claim LIKE ?
       ORDER BY recurrence_count DESC, last_seen_at DESC
       LIMIT ?`
    )
    .all(...APPROVED_MEMORY_STATUSES, like, Number(filter.limit || 20) * 3)
    .map(cardRowToItem)
    .filter((card) => cardMatchesFilter(card, filter))
    .slice(0, Number(filter.limit || 20));
}

function likeSearchChunks(db, query, filter) {
  const terms = queryTerms(query);
  if (!terms.length) return [];
  const like = `%${terms[0]}%`;
  const clauses = ["chunks.text LIKE ?"];
  const args = [like];
  if (filter.customer) {
    clauses.push("source_traces.customer = ?");
    args.push(slugify(filter.customer));
  }
  if (filter.deployment) {
    clauses.push("source_traces.deployment = ?");
    args.push(slugify(filter.deployment));
  }
  args.push(Number(filter.limit || 20));
  return db
    .prepare(
      `SELECT chunks.*, source_traces.customer, source_traces.deployment, source_traces.tool,
              source_traces.title, source_traces.source_url, source_traces.source_timestamp, 0 AS rank
       FROM chunks
       JOIN source_traces ON source_traces.id = chunks.source_trace_id
       WHERE ${clauses.join(" AND ")}
       ORDER BY source_traces.imported_at DESC
       LIMIT ?`
    )
    .all(...args)
    .map(chunkRowToHit);
}

function chunkRowToHit(row) {
  return {
    id: row.id,
    sourceTraceId: row.source_trace_id,
    customer: row.customer,
    deployment: row.deployment,
    tool: row.tool,
    title: row.title,
    url: row.source_url,
    timestamp: row.source_timestamp,
    text: truncate(row.text, 420),
    startLine: row.start_line,
    endLine: row.end_line,
    rank: row.rank,
  };
}

function upsertEdgesInDb(db, edges, context = {}) {
  const insert = db.prepare(`
    INSERT OR IGNORE INTO graph_edges (
      id, from_node, edge_type, to_node, source_id, candidate_id, card_id, metadata_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const edge of edges || []) {
    if (!edge.from || !edge.type || !edge.to) continue;
    insert.run(
      edge.id || `G${shortHash(`${edge.from}:${edge.type}:${edge.to}`)}`,
      edge.from,
      edge.type,
      edge.to,
      edge.sourceId || context.sourceId || null,
      edge.candidateId || context.candidateId || null,
      edge.cardId || context.cardId || null,
      json(edge.metadata || {}),
      nowIso()
    );
  }
}

function audit(db, event) {
  db.prepare(`
    INSERT INTO audit_log (id, actor, action, entity_type, entity_id, created_at, metadata_json)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    `A${shortHash(`${event.action}:${event.entityType}:${event.entityId}:${nowIso()}:${Math.random()}`)}`,
    event.actor || "system",
    event.action,
    event.entityType,
    event.entityId,
    nowIso(),
    json(event.metadata || {})
  );
}

function auditEvent(event, root = process.cwd()) {
  return withDatabase(root, (db) => audit(db, event));
}

function ftsQuery(query) {
  const terms = queryTerms(query).slice(0, 8);
  return terms.map((term) => `${term}*`).join(" OR ");
}

function queryTerms(query) {
  const stop = new Set(["what", "when", "where", "which", "with", "from", "that", "this", "before", "after", "should", "could"]);
  return Array.from(
    new Set(
      String(query || "")
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .map((word) => word.trim())
        .filter((word) => word.length > 2 && !stop.has(word))
    )
  );
}

function overlapScore(a, b) {
  const left = new Set(queryTerms(a));
  const right = new Set(queryTerms(b));
  let score = 0;
  for (const word of left) if (right.has(word)) score += 1;
  return score;
}

function json(value) {
  return JSON.stringify(value == null ? null : value);
}

function parseJson(value, fallback) {
  try {
    const parsed = JSON.parse(value);
    return parsed == null ? fallback : parsed;
  } catch (_error) {
    return fallback;
  }
}

function uniqueBy(items, key) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const value = typeof key === "function" ? key(item) : item[key];
    if (seen.has(value)) continue;
    seen.add(value);
    out.push(item);
  }
  return out;
}

function unique(items) {
  return Array.from(new Set(items.filter(Boolean)));
}

module.exports = {
  databasePath,
  databaseReady,
  auditEvent,
  getSyncState,
  hasDatabase,
  initDatabase,
  loadCardsByIds,
  loadCardsFromDatabase,
  loadCandidatesFromDatabase,
  loadClustersFromDatabase,
  loadSourcesFromDatabase,
  persistSourceTrace,
  recordSyncState,
  replacePatternClusters,
  searchApprovedCards,
  searchChunks,
  sourceHashesFromDatabase,
  traverseGraph,
  upsertCandidate,
  upsertCard,
  upsertPatternCluster,
  validateEvidenceSources,
  withDatabase,
};
