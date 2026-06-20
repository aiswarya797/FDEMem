const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

function slugify(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function humanize(value) {
  return String(value || "unknown")
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function sha256(value) {
  return crypto.createHash("sha256").update(String(value)).digest("hex");
}

function shortHash(value) {
  return crypto.createHash("sha1").update(String(value)).digest("hex").slice(0, 8);
}

function nowIso() {
  return new Date().toISOString();
}

function timestamp() {
  return new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 14);
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (_error) {
    return fallback;
  }
}

function writeJson(file, data) {
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
}

function parseFlags(argv) {
  const args = [];
  const flags = {};
  for (let index = 0; index < argv.length; index += 1) {
    const item = argv[index];
    if (!item.startsWith("--")) {
      args.push(item);
      continue;
    }
    const raw = item.slice(2);
    const eq = raw.indexOf("=");
    if (eq !== -1) {
      flags[raw.slice(0, eq)] = raw.slice(eq + 1);
      continue;
    }
    const next = argv[index + 1];
    if (!next || next.startsWith("--")) {
      flags[raw] = true;
    } else {
      flags[raw] = next;
      index += 1;
    }
  }
  return { args, flags };
}

function splitCsv(value) {
  return String(value || "")
    .split(",")
    .map((item) => slugify(item))
    .filter(Boolean);
}

function relativeToCwd(file) {
  const rel = path.relative(process.cwd(), file);
  return rel && !rel.startsWith("..") ? rel : file;
}

function walkFiles(root, options = {}) {
  const skip = new Set(options.skip || [".git", ".fieldmemo", "node_modules", "dist", "coverage"]);
  const out = [];
  function walk(current) {
    const stat = fs.statSync(current);
    if (stat.isDirectory()) {
      const base = path.basename(current);
      if (skip.has(base)) return;
      for (const child of fs.readdirSync(current).sort()) walk(path.join(current, child));
      return;
    }
    out.push(current);
  }
  walk(root);
  return out;
}

function truncate(text, max = 240) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 3).trim()}...`;
}

module.exports = {
  ensureDir,
  humanize,
  nowIso,
  parseFlags,
  readJson,
  relativeToCwd,
  sha256,
  shortHash,
  slugify,
  splitCsv,
  timestamp,
  truncate,
  walkFiles,
  writeJson,
};
