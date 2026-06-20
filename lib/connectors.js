const { importPath } = require("./importers");
const { splitCsv } = require("./util");

async function syncConnection(connection) {
  if (connection.type === "folder") return importPath(connection.path, connection);
  if (connection.type === "slack") return syncSlack(connection);
  if (connection.type === "linear") return syncLinear(connection);
  if (connection.type === "notion") return syncNotion(connection);
  if (connection.type === "github") return syncGitHub(connection);
  throw new Error(`unsupported connection type: ${connection.type}`);
}

function tokenFromEnv(connection, fallbackName) {
  const envName = connection.tokenEnv || fallbackName;
  const token = process.env[envName];
  if (!token) throw new Error(`${connection.type} token missing. Set ${envName}.`);
  return token;
}

async function syncSlack(connection) {
  const token = tokenFromEnv(connection, "SLACK_BOT_TOKEN");
  if (!connection.channel) throw new Error("slack connection needs --channel");
  const limit = Number(connection.limit || 100);
  const url = new URL("https://slack.com/api/conversations.history");
  url.searchParams.set("channel", connection.channel);
  url.searchParams.set("limit", String(limit));
  const data = await fetchJson(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!data.ok) throw new Error(`slack error: ${data.error || "unknown"}`);
  return [
    {
      customer: connection.customer,
      tool: "slack",
      title: `Slack ${connection.channel}`,
      url: `slack:${connection.channel}`,
      tags: splitCsv(connection.tags),
      text: (data.messages || [])
        .reverse()
        .map((msg) => `${msg.ts || ""} ${msg.user || "unknown"}: ${msg.text || ""}`)
        .join("\n"),
    },
  ];
}

async function syncLinear(connection) {
  const token = tokenFromEnv(connection, "LINEAR_API_KEY");
  const hasTeam = Boolean(connection.teamKey);
  const query = hasTeam
    ? `
    query FieldmemoIssues($first: Int!, $teamKey: String) {
      issues(first: $first, filter: { team: { key: { eq: $teamKey } } }) {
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
  const variables = hasTeam ? { first: Number(connection.limit || 50), teamKey: connection.teamKey } : { first: Number(connection.limit || 50) };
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
  return issues.map((issue) => ({
    customer: connection.customer,
    tool: "linear",
    title: `${issue.identifier} ${issue.title}`,
    url: issue.url,
    tags: splitCsv(connection.tags),
    timestamp: issue.updatedAt,
    text: [
      issue.title,
      issue.description || "",
      ...(issue.comments?.nodes || []).map((comment) => `${comment.createdAt} ${comment.user?.name || "unknown"}: ${comment.body}`),
    ].join("\n\n"),
  }));
}

async function syncNotion(connection) {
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
    }),
  });
  const pages = data.results || [];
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
      timestamp: page.last_edited_time,
      text: [`Notion page: ${title}`, ...blocks].join("\n"),
    });
  }
  return items;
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

async function syncGitHub(connection) {
  const token = process.env[connection.tokenEnv || "GITHUB_TOKEN"];
  const repo = connection.repo ? `repo:${connection.repo} ` : "";
  const query = encodeURIComponent(`${repo}${connection.query || connection.customer} type:issue`);
  const url = `https://api.github.com/search/issues?q=${query}&per_page=${Number(connection.limit || 50)}`;
  const headers = { "User-Agent": "fieldmemo" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const data = await fetchJson(url, { headers });
  return (data.items || []).map((item) => ({
    customer: connection.customer,
    tool: item.pull_request ? "github-pr" : "github-issue",
    title: item.title,
    url: item.html_url,
    author: item.user?.login,
    tags: splitCsv(connection.tags),
    timestamp: item.updated_at,
    text: [item.title, item.body || ""].join("\n\n"),
  }));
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

module.exports = { syncConnection };
