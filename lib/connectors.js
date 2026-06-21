const fs = require("fs");
const path = require("path");
const { importPath } = require("./importers");
const { sha256, splitCsv, walkFiles } = require("./util");

async function syncConnection(connection, options = {}) {
  if (connection.type === "folder") return syncFolder(connection, options.syncState);
  if (connection.type === "slack") return syncSlack(connection, options.syncState);
  if (connection.type === "linear") return syncLinear(connection, options.syncState);
  if (connection.type === "notion") return syncNotion(connection, options.syncState);
  if (connection.type === "github") return syncGitHub(connection, options.syncState);
  throw new Error(`unsupported connection type: ${connection.type}`);
}

function syncFolder(connection, syncState) {
  const root = path.resolve(connection.path);
  const previous = syncState?.metadata?.folderFiles || {};
  const nextFiles = {};
  const changedFiles = [];
  for (const file of walkFiles(root)) {
    if (!fs.statSync(file).isFile()) continue;
    const stat = fs.statSync(file);
    const raw = fs.readFileSync(file);
    const hash = sha256(raw);
    const key = path.relative(root, file);
    nextFiles[key] = { hash, mtimeMs: stat.mtimeMs, size: stat.size };
    if (!previous[key] || previous[key].hash !== hash) changedFiles.push(file);
  }
  const items = changedFiles.flatMap((file) => importPath(file, connection));
  return withSync(items, {
    cursor: String(Math.max(0, ...Object.values(nextFiles).map((item) => item.mtimeMs || 0))),
    lastHash: sha256(JSON.stringify(nextFiles)),
    metadata: { folderFiles: nextFiles },
  });
}

function tokenFromEnv(connection, fallbackName) {
  const envName = connection.tokenEnv || fallbackName;
  const token = process.env[envName];
  if (!token) throw new Error(`${connection.type} token missing. Set ${envName}.`);
  return token;
}

async function syncSlack(connection, syncState) {
  const token = tokenFromEnv(connection, "SLACK_BOT_TOKEN");
  if (!connection.channel) throw new Error("slack connection needs --channel");
  const limit = Number(connection.limit || 100);
  const url = new URL("https://slack.com/api/conversations.history");
  url.searchParams.set("channel", connection.channel);
  url.searchParams.set("limit", String(limit));
  if (syncState?.cursor) url.searchParams.set("oldest", syncState.cursor);
  const data = await fetchJson(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!data.ok) throw new Error(`slack error: ${data.error || "unknown"}`);
  const messages = data.messages || [];
  const cursor = newest([syncState?.cursor, ...messages.map((msg) => msg.ts).filter(Boolean)]) || syncState?.cursor || null;
  return withSync(
    [
    {
      customer: connection.customer,
      tool: "slack",
      title: `Slack ${connection.channel}`,
      url: `slack:${connection.channel}`,
      tags: splitCsv(connection.tags),
      permissionsScope: connection.permissionsScope || "local",
      text: messages
        .reverse()
        .map((msg) => `${msg.ts || ""} ${msg.user || "unknown"}: ${msg.text || ""}`)
        .join("\n"),
    },
    ].filter((item) => item.text.trim()),
    { cursor, metadata: { slackChannel: connection.channel } }
  );
}

async function syncLinear(connection, syncState) {
  const token = tokenFromEnv(connection, "LINEAR_API_KEY");
  const hasTeam = Boolean(connection.teamKey);
  const hasUpdatedAfter = Boolean(syncState?.cursor);
  const query = hasTeam
    ? `
    query FieldmemoIssues($first: Int!, $teamKey: String, $updatedAfter: DateTime) {
      issues(first: $first, filter: { team: { key: { eq: $teamKey } }, updatedAt: { gt: $updatedAfter } }) {
        nodes {
          identifier
          title
          description
          url
          createdAt
          updatedAt
          comments(first: 20) {
            nodes { body createdAt user { name } }
          }
        }
      }
    }
  `
    : hasUpdatedAfter
      ? `
    query FieldmemoIssues($first: Int!, $updatedAfter: DateTime) {
      issues(first: $first, filter: { updatedAt: { gt: $updatedAfter } }) {
        nodes {
          identifier
          title
          description
          url
          createdAt
          updatedAt
          comments(first: 20) {
            nodes { body createdAt user { name } }
          }
        }
      }
    }
  `
    : `
    query FieldmemoIssues($first: Int!) {
      issues(first: $first) {
        nodes {
          identifier
          title
          description
          url
          createdAt
          updatedAt
          comments(first: 20) {
            nodes { body createdAt user { name } }
          }
        }
      }
    }
  `;
  const variables = hasTeam
    ? { first: Number(connection.limit || 50), teamKey: connection.teamKey, updatedAfter: syncState?.cursor || "1970-01-01T00:00:00.000Z" }
    : hasUpdatedAfter
      ? { first: Number(connection.limit || 50), updatedAfter: syncState.cursor }
      : { first: Number(connection.limit || 50) };
  const data = await fetchJson("https://api.linear.app/graphql", {
    method: "POST",
    headers: { Authorization: token, "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  if (data.errors) throw new Error(`linear error: ${data.errors[0]?.message || "unknown"}`);
  const needle = String(connection.query || connection.customer || "").toLowerCase();
  const issues = (data.data?.issues?.nodes || []).filter((issue) => {
    if (hasTeam || !needle) return true;
    return [issue.identifier, issue.title, issue.description, ...(issue.comments?.nodes || []).map((comment) => comment.body)]
      .join("\n")
      .toLowerCase()
      .includes(needle);
  });
  const items = issues.map((issue) => ({
    customer: connection.customer,
    tool: "linear",
    title: `${issue.identifier} ${issue.title}`,
    url: issue.url,
    tags: splitCsv(connection.tags),
    permissionsScope: connection.permissionsScope || "local",
    timestamp: issue.updatedAt,
    text: [
      issue.title,
      issue.description || "",
      ...(issue.comments?.nodes || []).map((comment) => `${comment.createdAt} ${comment.user?.name || "unknown"}: ${comment.body}`),
    ].join("\n\n"),
  }));
  return withSync(items, { cursor: newest([syncState?.cursor, ...issues.map((issue) => issue.updatedAt).filter(Boolean)]) });
}

async function syncNotion(connection, syncState) {
  const token = tokenFromEnv(connection, "NOTION_API_KEY");
  const data = await fetchJson("https://api.notion.com/v1/search", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "Notion-Version": "2022-06-28",
    },
    body: JSON.stringify({
      query: connection.query || connection.customer,
      page_size: Number(connection.limit || 20),
      filter: { property: "object", value: "page" },
      sort: { direction: "descending", timestamp: "last_edited_time" },
    }),
  });
  const pages = (data.results || []).filter((page) => !syncState?.cursor || String(page.last_edited_time || "") > String(syncState.cursor));
  const items = [];
  for (const page of pages) {
    const title = notionTitle(page) || page.id;
    const blocks = await fetchNotionBlocks(token, page.id);
    items.push({
      customer: connection.customer,
      tool: "notion",
      title,
      url: page.url,
      tags: splitCsv(connection.tags),
      permissionsScope: connection.permissionsScope || "local",
      timestamp: page.last_edited_time,
      text: [`Notion page: ${title}`, ...blocks].join("\n"),
    });
  }
  return withSync(items, {
    cursor: newest([syncState?.cursor, ...(data.results || []).map((page) => page.last_edited_time).filter(Boolean)]),
    metadata: { nextCursor: data.next_cursor || null, hasMore: Boolean(data.has_more) },
  });
}

async function fetchNotionBlocks(token, blockId) {
  const url = `https://api.notion.com/v1/blocks/${blockId}/children?page_size=100`;
  const data = await fetchJson(url, {
    headers: { Authorization: `Bearer ${token}`, "Notion-Version": "2022-06-28" },
  });
  return (data.results || []).map(blockToText).filter(Boolean);
}

function notionTitle(page) {
  for (const value of Object.values(page.properties || {})) {
    if (value.type === "title") return (value.title || []).map((item) => item.plain_text).join("");
  }
  return "";
}

function blockToText(block) {
  const rich = block[block.type]?.rich_text || [];
  return rich.map((item) => item.plain_text).join("");
}

async function syncGitHub(connection, syncState) {
  const token = process.env[connection.tokenEnv || "GITHUB_TOKEN"];
  const repo = connection.repo ? `repo:${connection.repo} ` : "";
  const since = syncState?.cursor ? ` updated:>=${String(syncState.cursor).slice(0, 10)}` : "";
  const query = encodeURIComponent(`${repo}${connection.query || connection.customer} type:issue${since}`);
  const url = `https://api.github.com/search/issues?q=${query}&per_page=${Number(connection.limit || 50)}`;
  const headers = { "User-Agent": "fieldmemo" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const data = await fetchJson(url, { headers });
  const items = (data.items || []).map((item) => ({
    customer: connection.customer,
    tool: item.pull_request ? "github-pr" : "github-issue",
    title: item.title,
    url: item.html_url,
    author: item.user?.login,
    tags: splitCsv(connection.tags),
    permissionsScope: connection.permissionsScope || "local",
    timestamp: item.updated_at,
    text: [item.title, item.body || ""].join("\n\n"),
  }));
  return withSync(items, { cursor: newest([syncState?.cursor, ...items.map((item) => item.timestamp).filter(Boolean)]) });
}

async function fetchJson(url, options = {}) {
  const response = await fetch(url, options);
  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch (_error) {
    throw new Error(`expected JSON from ${url}`);
  }
  if (!response.ok) throw new Error(data.message || data.error || `${response.status} ${response.statusText}`);
  return data;
}

function withSync(items, sync) {
  Object.defineProperty(items, "sync", { value: sync || {}, enumerable: false });
  return items;
}

function newest(items) {
  return items.filter(Boolean).sort().slice(-1)[0] || null;
}

module.exports = { syncConnection };
