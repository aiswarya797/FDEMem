const { truncate } = require("./util");

const SECTION_DEFS = [
  {
    heading: "Outcome And Done Definition",
    keywords: ["outcome", "success", "done", "complete", "metric", "roi", "pilot", "poc", "go-live", "live", "production", "adoption"],
    questions: ["What metric proves this worked?", "What user behavior proves adoption?"],
  },
  {
    heading: "Stakeholder Map",
    keywords: ["sponsor", "champion", "operator", "user", "it partner", "vendor", "owner", "approver"],
    questions: ["Who actually does the work?", "Who can unblock systems and access?"],
  },
  {
    heading: "Real Workflow And Hidden Workarounds",
    keywords: ["workflow", "process", "operator", "manual", "spreadsheet", "workaround", "exception", "edge case", "approval", "input", "output"],
    questions: ["Which operator walked through a real case?", "What workaround is not in official docs?"],
  },
  {
    heading: "Systems Data And Access Checklist",
    keywords: ["erp", "crm", "api", "database", "access", "credential", "sandbox", "test environment", "data", "firewall", "on-prem", "business central", "salesforce"],
    questions: ["Who controls each system?", "Is there a sandbox with real cases?"],
  },
  {
    heading: "Integration Risks",
    keywords: ["risk", "blocked", "blocker", "waiting", "dependency", "unknown", "no api", "custom", "undocumented", "legacy", "partner", "delay", "fragile"],
    questions: ["Which integration assumption can break timeline?", "Which external partner can stall work?"],
  },
  {
    heading: "First End-To-End Slice",
    keywords: ["first slice", "mvp", "pilot", "poc", "two weeks", "one week", "narrow", "end-to-end", "real data", "rough", "iteration"],
    questions: ["What narrow workflow can run on real data in one or two weeks?"],
  },
  {
    heading: "Eval Criteria And Feedback Loop",
    keywords: ["eval", "accuracy", "error", "feedback", "ground truth", "human in the loop", "acceptable", "correct", "review", "guardrail", "metric", "sample"],
    questions: ["What does correct output mean?", "How will operators give feedback?"],
  },
  {
    heading: "Reusable Patterns Found",
    keywords: ["pattern", "reuse", "reusable", "similar", "template", "primitive", "connector", "playbook", "again", "same"],
    questions: ["Which part should next FDE reuse?"],
  },
  {
    heading: "Product-Gap Candidates",
    keywords: ["product gap", "feature request", "missing feature", "platform should", "should support", "core product", "product team", "roadmap", "gap"],
    questions: ["Is this one-off or recurring?", "What product primitive would prevent repeat work?"],
  },
];

const PATTERNS = {
  "erp-integration": ["erp", "business central", "sap", "netsuite", "sales order", "purchase order", "invoice", "ledger"],
  "operator-shadowing": ["operator", "shadow", "workaround", "spreadsheet", "manual", "edge case"],
  "identity-auth": ["auth", "sso", "oauth", "saml", "permission", "role", "access"],
  "external-it-partner": ["it partner", "vendor", "firewall", "whitelist", "on-prem", "credential"],
  "eval-feedback-loop": ["eval", "accuracy", "feedback", "ground truth", "human in the loop", "acceptable error"],
  "narrow-first-slice": ["first slice", "poc", "pilot", "two weeks", "end-to-end", "real data"],
  "product-gap-signal": ["product gap", "missing feature", "feature request", "core product", "should support"],
  "approval-routing": ["approver", "approval", "sign off", "hierarchy", "review"],
};

function candidates(source) {
  const out = [];
  for (const raw of String(source.body || "").split(/\n/)) {
    const line = raw.replace(/^\s*[-*#>]+\s*/, "").trim();
    if (!line || line.startsWith("---") || line === "{" || line === "}") continue;
    const parts = line.length > 300 ? line.split(/(?<=[.!?])\s+/) : [line];
    for (const part of parts) {
      const text = part.trim();
      if (text.length > 20) out.push(text);
    }
  }
  return out;
}

function keywordScore(text, keywords) {
  const lower = text.toLowerCase();
  let score = 0;
  for (const keyword of keywords) {
    if (keyword.includes(" ")) {
      if (lower.includes(keyword)) score += 2;
    } else if (new RegExp(`\\b${escapeRegExp(keyword)}\\b`).test(lower)) {
      score += 1;
    }
  }
  return score;
}

function pickEvidence(sources, keywords, limit = 8) {
  const hits = [];
  for (const source of sources) {
    for (const text of candidates(source)) {
      const score = keywordScore(text, keywords);
      if (score > 0) hits.push({ ...sourceRef(source), text: truncate(text), score });
    }
  }
  return dedupe(hits.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))).slice(0, limit);
}

function sourceRef(source) {
  return {
    id: source.id,
    customer: source.customer,
    tool: source.tool,
    title: source.title,
    url: source.url,
  };
}

function dedupe(items) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const key = item.text.toLowerCase().replace(/\W+/g, " ").trim();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function relevantSources(sources, question, limit = 10) {
  const words = question
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 2);
  const scored = sources.map((source) => ({
    source,
    score: keywordScore(`${source.title}\n${source.body}`, words),
  }));
  return scored
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((item) => item.source);
}

function evidenceMarkdown(items, empty = "No evidence found yet.") {
  if (!items.length) return [`- ${empty}`];
  return items.map((item) => {
    const link = item.url ? ` ${item.url}` : "";
    return `- ${item.text} [${item.id}${link}]`;
  });
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

module.exports = {
  PATTERNS,
  SECTION_DEFS,
  evidenceMarkdown,
  pickEvidence,
  relevantSources,
};
