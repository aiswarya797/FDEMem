const fs = require("fs");
const path = require("path");
const {
  ensureDir,
  nowIso,
  readJson,
  relativeToCwd,
  sha256,
  shortHash,
  slugify,
  timestamp,
  writeJson,
} = require("./util");
const { redactSourceItem } = require("./redaction");
const {
  auditEvent,
  databaseReady,
  initDatabase,
  loadSourcesFromDatabase,
  persistSourceTrace,
  sourceHashesFromDatabase,
  upsertCandidate,
  upsertCard,
  upsertPatternCluster,
  validateEvidenceSources,
} = require("./db");

function paths(root = process.cwd()) {
  return {
    root,
    configDir: path.join(root, ".fieldmemo"),
    config: path.join(root, ".fieldmemo", "config.json"),
    connections: path.join(root, ".fieldmemo", "connections.json"),
    index: path.join(root, ".fieldmemo", "sources.jsonl"),
    sources: path.join(root, "sources"),
    briefs: path.join(root, "briefs"),
    memory: path.join(root, "memory"),
  };
}

function initWorkspace(root = process.cwd()) {
  const p = paths(root);
  [
    p.configDir,
    p.sources,
    p.briefs,
    path.join(p.memory, "candidates"),
    path.join(p.memory, "cards"),
    path.join(p.memory, "clusters"),
    path.join(p.memory, "patterns"),
    path.join(p.memory, "preflight"),
  ].forEach(ensureDir);
  if (!fs.existsSync(p.config)) {
    writeJson(p.config, {
      version: "0.1.0",
      createdAt: nowIso(),
      storage: "sqlite-local",
    });
  }
  if (!fs.existsSync(p.connections)) writeJson(p.connections, { connections: [] });
  initDatabase(root);
  const migrationMarker = path.join(p.configDir, "migrated-sources-to-sqlite");
  if (!fs.existsSync(migrationMarker)) {
    migrateLegacySources(root);
    fs.writeFileSync(migrationMarker, `${nowIso()}\n`);
  }
  const memoryMigrationMarker = path.join(p.configDir, "migrated-memory-to-sqlite");
  if (!fs.existsSync(memoryMigrationMarker)) {
    migrateLegacyMemory(root);
    fs.writeFileSync(memoryMigrationMarker, `${nowIso()}\n`);
  }
}

function listConnections(root = process.cwd()) {
  initWorkspace(root);
  return readJson(paths(root).connections, { connections: [] }).connections || [];
}

function saveConnection(connection, root = process.cwd()) {
  initWorkspace(root);
  const p = paths(root);
  const data = readJson(p.connections, { connections: [] });
  const next = {
    id: connection.id || shortHash(JSON.stringify(connection)),
    createdAt: connection.createdAt || nowIso(),
    ...connection,
  };
  data.connections = (data.connections || []).filter((item) => item.id !== next.id);
  data.connections.push(next);
  writeJson(p.connections, data);
  return next;
}

function sourceHashes(root = process.cwd()) {
  const file = paths(root).index;
  const hashes = sourceHashesFromDatabase(root);
  if (!fs.existsSync(file)) return hashes;
  for (const digest of fs
      .readFileSync(file, "utf8")
      .split(/\n/)
      .filter(Boolean)
      .map((line) => {
        try {
          return JSON.parse(line).sha256;
        } catch (_error) {
          return null;
        }
      })
      .filter(Boolean)) {
    hashes.add(digest);
  }
  return hashes;
}

function appendIndex(row, root = process.cwd()) {
  const file = paths(root).index;
  ensureDir(path.dirname(file));
  fs.appendFileSync(file, `${JSON.stringify(row)}\n`);
}

function addSource(item, root = process.cwd()) {
  initWorkspace(root);
  const sanitized = item.redactionStatus === "redacted" ? item : redactSourceItem(item);
  const customer = slugify(sanitized.customer);
  const deployment = sanitized.deployment ? slugify(sanitized.deployment) : null;
  if (!customer) throw new Error("customer required");
  const body = String(sanitized.text || "").trim();
  if (!body) return { skipped: true, reason: "empty" };
  const digest = sha256(`${customer}\n${deployment || ""}\n${sanitized.tool || "unknown"}\n${sanitized.url || sanitized.title || ""}\n${body}`);
  if (sourceHashes(root).has(digest)) return { skipped: true, reason: "duplicate" };

  const sourceId = `S${shortHash(`${customer}:${sanitized.tool}:${sanitized.url}:${digest}`)}`;
  const folder = path.join(paths(root).sources, customer);
  ensureDir(folder);
  const filename = `${timestamp()}-${sourceId}-${slugify(sanitized.title || sanitized.tool || "source") || "source"}.md`;
  const file = path.join(folder, filename);
  const frontmatter = {
    id: sourceId,
    customer,
    deployment,
    tool: sanitized.tool || "local",
    title: sanitized.title || null,
    url: sanitized.url || null,
    author: sanitized.author || null,
    timestamp: sanitized.timestamp || null,
    tags: sanitized.tags || [],
    permissionsScope: sanitized.permissionsScope || "local",
    redactionStatus: sanitized.redactionStatus || "none",
    metadata: sanitized.metadata || {},
    importedAt: nowIso(),
    sha256: digest,
  };
  fs.writeFileSync(file, `---\n${JSON.stringify(frontmatter, null, 2)}\n---\n\n${body}\n`);
  appendIndex({ ...frontmatter, path: relativeToCwd(file) }, root);
  persistSourceTrace({ ...frontmatter, path: relativeToCwd(file), rawText: body, hash: digest }, root);
  return { skipped: false, sourceId, file };
}

function parseSourceFile(file) {
  const raw = fs.readFileSync(file, "utf8");
  let meta = {};
  let body = raw;
  if (raw.startsWith("---\n")) {
    const end = raw.indexOf("\n---\n", 4);
    if (end !== -1) {
      try {
        meta = JSON.parse(raw.slice(4, end));
      } catch (_error) {
        meta = {};
      }
      body = raw.slice(end + 5);
    }
  }
  return {
    id: meta.id || path.basename(file, ".md"),
    customer: meta.customer || path.basename(path.dirname(file)),
    tool: meta.tool || "local",
    title: meta.title || path.basename(file),
    url: meta.url || null,
    author: meta.author || null,
    timestamp: meta.timestamp || null,
    importedAt: meta.importedAt || null,
    sha256: meta.sha256 || null,
    permissionsScope: meta.permissionsScope || "local",
    redactionStatus: meta.redactionStatus || "none",
    metadata: meta.metadata || {},
    deployment: meta.deployment || null,
    tags: Array.isArray(meta.tags) ? meta.tags : [],
    file,
    body,
  };
}

function loadSources(customer, root = process.cwd()) {
  initWorkspace(root);
  const databaseSources = loadSourcesFromDatabase(customer, root);
  if (databaseReady(root)) return databaseSources;
  const base = paths(root).sources;
  if (!fs.existsSync(base)) return [];
  const customers = customer ? [slugify(customer)] : fs.readdirSync(base);
  const files = [];
  for (const name of customers) {
    const dir = path.join(base, name);
    if (!fs.existsSync(dir)) continue;
    for (const file of fs.readdirSync(dir).sort()) {
      if (file.endsWith(".md")) files.push(path.join(dir, file));
    }
  }
  return files.map(parseSourceFile);
}

function migrateLegacyMemory(root = process.cwd()) {
  migrateLegacyCandidates(root);
  migrateLegacyCards(root);
  migrateLegacyClusters(root);
}

function migrateLegacyCandidates(root = process.cwd()) {
  for (const candidate of readLegacyJsonDir(path.join(paths(root).memory, "candidates"))) {
    try {
      if (!candidate || !candidate.id) continue;
      const missing = validateEvidenceSources(candidate.evidence || [], root);
      if (missing.length) {
        warnSkippedLegacy("MemoryCandidate", candidate.id, missing, root);
        continue;
      }
      upsertCandidate(candidate, root);
    } catch (error) {
      warnSkippedLegacy("MemoryCandidate", candidate && candidate.id, [error.message], root);
    }
  }
}

function migrateLegacyCards(root = process.cwd()) {
  for (const card of readLegacyJsonDir(path.join(paths(root).memory, "cards"))) {
    try {
      if (!card || !card.id) continue;
      const missing = validateEvidenceSources(card.evidence || [], root);
      if (missing.length) {
        warnSkippedLegacy("MemoryCard", card.id, missing, root);
        continue;
      }
      upsertCard(card, root);
    } catch (error) {
      warnSkippedLegacy("MemoryCard", card && card.id, [error.message], root);
    }
  }
}

function migrateLegacyClusters(root = process.cwd()) {
  for (const cluster of readLegacyJsonDir(path.join(paths(root).memory, "clusters"))) {
    try {
      if (!cluster || !cluster.id) continue;
      upsertPatternCluster(cluster, root);
    } catch (error) {
      warnSkippedLegacy("PatternCluster", cluster && cluster.id, [error.message], root);
    }
  }
}

function readLegacyJsonDir(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((file) => file.endsWith(".json"))
    .sort()
    .map((file) => readJson(path.join(dir, file), null))
    .filter(Boolean);
}

function warnSkippedLegacy(entityType, entityId, reasons, root) {
  const id = entityId || "unknown";
  const reason = reasons.filter(Boolean).join(", ") || "unknown";
  console.warn(`fieldmemo: skipped legacy ${entityType} ${id}: ${reason}`);
  auditEvent(
    {
      action: "legacy_memory.skipped",
      entityType,
      entityId: id,
      metadata: { reasons },
    },
    root
  );
}

function migrateLegacySources(root = process.cwd()) {
  const base = paths(root).sources;
  if (!fs.existsSync(base)) return;
  const files = [];
  for (const customer of fs.readdirSync(base)) {
    const dir = path.join(base, customer);
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) continue;
    for (const file of fs.readdirSync(dir).sort()) {
      if (file.endsWith(".md")) files.push(path.join(dir, file));
    }
  }
  for (const file of files) {
    const source = parseSourceFile(file);
    persistSourceTrace(
      {
        id: source.id,
        customer: source.customer,
        deployment: source.deployment,
        tool: source.tool,
        title: source.title,
        url: source.url,
        author: source.author,
        timestamp: source.timestamp,
        importedAt: source.importedAt,
        hash: source.sha256,
        tags: source.tags,
        path: relativeToCwd(file),
        rawText: source.body,
      },
      root
    );
  }
}

module.exports = {
  addSource,
  initWorkspace,
  listConnections,
  loadSources,
  paths,
  saveConnection,
};
