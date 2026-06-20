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
      storage: "local-files",
    });
  }
  if (!fs.existsSync(p.connections)) writeJson(p.connections, { connections: [] });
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
  if (!fs.existsSync(file)) return new Set();
  return new Set(
    fs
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
      .filter(Boolean)
  );
}

function appendIndex(row, root = process.cwd()) {
  const file = paths(root).index;
  ensureDir(path.dirname(file));
  fs.appendFileSync(file, `${JSON.stringify(row)}\n`);
}

function addSource(item, root = process.cwd()) {
  initWorkspace(root);
  const customer = slugify(item.customer);
  const deployment = item.deployment ? slugify(item.deployment) : null;
  if (!customer) throw new Error("customer required");
  const body = String(item.text || "").trim();
  if (!body) return { skipped: true, reason: "empty" };
  const digest = sha256(`${customer}\n${deployment || ""}\n${item.tool || "unknown"}\n${item.url || item.title || ""}\n${body}`);
  if (sourceHashes(root).has(digest)) return { skipped: true, reason: "duplicate" };

  const sourceId = `S${shortHash(`${customer}:${item.tool}:${item.url}:${digest}`)}`;
  const folder = path.join(paths(root).sources, customer);
  ensureDir(folder);
  const filename = `${timestamp()}-${sourceId}-${slugify(item.title || item.tool || "source") || "source"}.md`;
  const file = path.join(folder, filename);
  const frontmatter = {
    id: sourceId,
    customer,
    deployment,
    tool: item.tool || "local",
    title: item.title || null,
    url: item.url || null,
    author: item.author || null,
    timestamp: item.timestamp || null,
    tags: item.tags || [],
    importedAt: nowIso(),
    sha256: digest,
  };
  fs.writeFileSync(file, `---\n${JSON.stringify(frontmatter, null, 2)}\n---\n\n${body}\n`);
  appendIndex({ ...frontmatter, path: relativeToCwd(file) }, root);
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
    deployment: meta.deployment || null,
    tags: Array.isArray(meta.tags) ? meta.tags : [],
    file,
    body,
  };
}

function loadSources(customer, root = process.cwd()) {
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

module.exports = {
  addSource,
  initWorkspace,
  listConnections,
  loadSources,
  paths,
  saveConnection,
};
