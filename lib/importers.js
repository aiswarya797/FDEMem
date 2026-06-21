const fs = require("fs");
const path = require("path");
const { relativeToCwd, splitCsv, truncate, walkFiles } = require("./util");

const SUPPORTED = new Set([".md", ".txt", ".log", ".json", ".jsonl", ".csv"]);

function importPath(inputPath, options) {
  const root = path.resolve(inputPath);
  if (!fs.existsSync(root)) throw new Error(`path not found: ${inputPath}`);
  const files = fs.statSync(root).isDirectory() ? walkFiles(root) : [root];
  const tags = splitCsv(options.tags);
  const items = [];
  for (const file of files) {
    const ext = path.extname(file).toLowerCase();
    if (!SUPPORTED.has(ext)) continue;
    items.push(...fileToSourceItems(file, { ...options, tags }));
  }
  return items;
}

function fileToSourceItems(file, options) {
  const ext = path.extname(file).toLowerCase();
  const raw = fs.readFileSync(file, "utf8");
  if (ext === ".json") return jsonToSourceItems(raw, file, options);
  if (ext === ".jsonl") return jsonlToSourceItems(raw, file, options);
  if (ext === ".csv") return csvToSourceItems(raw, file, options);
  return [
    {
      customer: options.customer,
      tool: "local",
      title: path.basename(file),
      url: relativeToCwd(file),
      tags: options.tags,
      permissionsScope: options.permissionsScope || "local",
      text: raw,
    },
  ];
}

function jsonToSourceItems(raw, file, options) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch (_error) {
    return [
      {
        customer: options.customer,
        tool: "local-json",
        title: path.basename(file),
        url: relativeToCwd(file),
        tags: options.tags,
        permissionsScope: options.permissionsScope || "local",
        text: raw,
      },
    ];
  }
  if (Array.isArray(data) && data.some((item) => item && typeof item === "object" && "text" in item)) {
    return [
      {
        customer: options.customer,
        tool: "slack-export",
        title: path.basename(file),
        url: file,
      tags: options.tags,
      permissionsScope: options.permissionsScope || "local",
      text: data
          .map((msg) => {
            const user = msg.user_profile?.real_name || msg.user || "unknown";
            return `${msg.ts || ""} ${user}: ${msg.text || ""}`;
          })
          .join("\n"),
      },
    ];
  }
  if (data.info && data.item) {
    return postmanToSourceItems(data, file, options);
  }
  return [
    {
      customer: options.customer,
      tool: "json",
      title: path.basename(file),
      url: relativeToCwd(file),
      tags: options.tags,
      permissionsScope: options.permissionsScope || "local",
      text: JSON.stringify(data, null, 2),
    },
  ];
}

function jsonlToSourceItems(raw, file, options) {
  return [
    {
      customer: options.customer,
      tool: "jsonl",
      title: path.basename(file),
      url: relativeToCwd(file),
      tags: options.tags,
      permissionsScope: options.permissionsScope || "local",
      text: raw
        .split(/\n/)
        .filter(Boolean)
        .map((line) => {
          try {
            return JSON.stringify(JSON.parse(line));
          } catch (_error) {
            return line;
          }
        })
        .join("\n"),
    },
  ];
}

function csvToSourceItems(raw, file, options) {
  const lines = raw.split(/\r?\n/).filter(Boolean);
  if (!lines.length) return [];
  const header = splitCsvLine(lines[0]);
  const rows = lines.slice(1).map((line) => splitCsvLine(line));
  return [
    {
      customer: options.customer,
      tool: "csv",
      title: path.basename(file),
      url: relativeToCwd(file),
      tags: options.tags,
      permissionsScope: options.permissionsScope || "local",
      text: rows
        .map((row) => header.map((key, index) => `${key}: ${row[index] || ""}`).join("; "))
        .join("\n"),
    },
  ];
}

function splitCsvLine(line) {
  const out = [];
  let current = "";
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"') {
      quoted = !quoted;
    } else if (char === "," && !quoted) {
      out.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  out.push(current.trim());
  return out;
}

function postmanToSourceItems(collection, file, options) {
  const lines = [`Postman collection: ${collection.info?.name || path.basename(file)}`];
  function visit(items, prefix = []) {
    for (const item of items || []) {
      if (item.item) {
        visit(item.item, [...prefix, item.name || "folder"]);
        continue;
      }
      const req = item.request || {};
      const method = req.method || "GET";
      const url = typeof req.url === "string" ? req.url : req.url?.raw || "";
      lines.push(`${[...prefix, item.name || "request"].join(" / ")}: ${method} ${url}`);
      if (req.body?.raw) lines.push(`Body: ${truncate(req.body.raw, 600)}`);
    }
  }
  visit(collection.item || []);
  return [
    {
      customer: options.customer,
      tool: "postman",
      title: collection.info?.name || path.basename(file),
      url: relativeToCwd(file),
      tags: options.tags,
      permissionsScope: options.permissionsScope || "local",
      text: lines.join("\n"),
    },
  ];
}

module.exports = { importPath };
