const { humanize, slugify, truncate } = require("./util");
const { loadCardsByIds, loadCardsFromDatabase, searchApprovedCards, searchChunks, traverseGraph } = require("./db");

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

const SEMANTIC_EXPANSIONS = {
  auth: ["sso", "oauth", "saml", "permission", "access"],
  credentials: ["secret", "token", "api key", "password", "access"],
  blocked: ["waiting", "delay", "risk", "firewall", "approval"],
  approval: ["approver", "sign off", "review", "approved"],
  correction: ["feedback", "eval", "ground truth", "operator"],
  launch: ["go-live", "production", "pilot", "first slice"],
  revenue: ["roi", "outcome", "metric", "success"],
};

const MODE_WEIGHTS = {
  preflight: { integration_blocker: 5, deployment_risk: 4, open_question: 3, eval_criterion: 3, stakeholder_fact: 2 },
  brief: { integration_blocker: 3, deployment_risk: 3, operator_workaround: 3, eval_criterion: 2, product_gap: 2 },
  "product-digest": { product_gap: 5, operator_workaround: 3, reusable_pattern: 3, integration_blocker: 1 },
  "sales-risks": { sales_scoping_signal: 5, integration_blocker: 4, deployment_risk: 4, eval_criterion: 3 },
  changes: { decision: 5, open_question: 4, mitigation: 4, product_gap: 3, integration_blocker: 3 },
  patterns: { reusable_pattern: 5, product_gap: 3, operator_workaround: 3 },
  chat: {},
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

function hybridRetrieve(customer, question, options = {}, root = process.cwd()) {
  if (!customer && !options.allowCrossCustomer) {
    return emptyRetrieval(customer, question, options);
  }
  const filter = {
    customer: customer ? slugify(customer) : null,
    deployment: options.deployment ? slugify(options.deployment) : null,
  };
  const retriever = createRetrievalInterface(options, root);
  const keywordHits = retriever.keywordSearch(question, filter);
  const vectorHits = retriever.vectorSearch(question, filter);
  const cardHits = dedupeBy([...(keywordHits.cards || []), ...(vectorHits.cards || [])], "id");
  const chunkHits = dedupeBy([...(keywordHits.chunks || []), ...(vectorHits.chunks || [])], "id");
  const entityExpandedCards = expandAroundEntities(cardHits, filter, root);
  const graphExpansion = retriever.graphExpand({ cards: cardHits, chunks: chunkHits }, filter);
  const cards = retriever
    .rerank(question, dedupeBy([...cardHits, ...entityExpandedCards, ...graphExpansion.cards], "id"), options)
    .slice(0, options.cardLimit || 12);
  const conflicts = dedupeBy([...cards.flatMap((card) => card.conflicts || []), ...graphConflicts(graphExpansion.edges)], (item) =>
    [item.type, item.targetId, item.reason].join(":")
  );
  const missingInformation = missingInformationFor(question, cards, chunkHits);
  return {
    customer: filter.customer,
    deployment: filter.deployment,
    question,
    cards,
    chunks: chunkHits,
    graphExpandedCards: graphExpansion.cards,
    graphEdges: graphExpansion.edges,
    conflicts,
    missingInformation,
    recommendedAction: recommendedActionFor(question, cards, conflicts, missingInformation),
    confidence: confidenceFor(cards, chunkHits, conflicts, missingInformation),
    freshness: freshnessFor(cards, chunkHits),
  };
}

function emptyRetrieval(customer, question, options = {}) {
  return {
    customer: customer ? slugify(customer) : null,
    deployment: options.deployment ? slugify(options.deployment) : null,
    question,
    cards: [],
    chunks: [],
    graphExpandedCards: [],
    graphEdges: [],
    conflicts: [],
    missingInformation: ["Cross-customer retrieval is disabled unless explicitly allowed."],
    recommendedAction: "Choose a customer or pass an explicit cross-customer retrieval mode.",
    confidence: "low",
    freshness: "unknown",
  };
}

function createRetrievalInterface(options = {}, root = process.cwd()) {
  return {
    keywordSearch: options.keywordSearch || ((query, filter) => keywordSearch(query, filter, options, root)),
    vectorSearch: options.vectorSearch || ((query, filter) => localVectorSearch(query, filter, options, root)),
    rerank: options.rerank || localRerank,
    graphExpand: options.graphExpand || ((seed, filter) => graphExpand(seed, filter, options, root)),
  };
}

function keywordSearch(query, filter, options, root) {
  return {
    cards: searchApprovedCards(query, { ...filter, limit: options.cardLimit || 12 }, root),
    chunks: searchChunks(query, { ...filter, limit: options.chunkLimit || 12 }, root),
  };
}

function localVectorSearch(query, filter, options, root) {
  const expanded = semanticQuery(query);
  if (expanded === String(query || "")) return { cards: [], chunks: [] };
  return {
    cards: searchApprovedCards(expanded, { ...filter, limit: options.cardLimit || 12 }, root),
    chunks: searchChunks(expanded, { ...filter, limit: options.chunkLimit || 12 }, root),
  };
}

function localRerank(_query, cards, options = {}) {
  return cards.sort((a, b) => taskAwareCardScore(b, options.mode || options.task || "chat") - taskAwareCardScore(a, options.mode || options.task || "chat") || cardRankSort(a, b));
}

function semanticQuery(query) {
  const terms = queryTerms(query);
  const expanded = new Set(terms);
  for (const term of terms) for (const value of SEMANTIC_EXPANSIONS[term] || []) expanded.add(value);
  return Array.from(expanded).join(" ");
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

function taskAwareCardScore(card, mode) {
  const weights = MODE_WEIGHTS[mode] || MODE_WEIGHTS.chat;
  let score = (weights[card.type] || 0) * 10;
  score += severityWeight(card);
  score += lifecycleWeight(card);
  score += Math.min(4, card.recurrenceCount || 1);
  score += Math.min(3, (card.evidence || []).length);
  if ((card.missingFields || []).length) score += mode === "preflight" ? 5 : -1;
  if (mode === "sales-risks" && card.type === "sales_scoping_signal") score += 5;
  if (mode === "product-digest" && card.type === "product_gap") score += 5;
  return score;
}

function graphExpand(seed, filter, options, root) {
  const startNodes = graphStartNodes(seed);
  if (!startNodes.length) return { cards: [], edges: [], nodes: [] };
  const graph = traverseGraph(
    startNodes,
    {
      maxHops: options.graphHops || 2,
      maxNodes: options.graphMaxNodes || 80,
    },
    root
  );
  const seedIds = new Set((seed.cards || []).map((card) => card.id));
  const cards = loadCardsByIds(graph.cardIds, root)
    .filter((card) => !seedIds.has(card.id))
    .filter((card) => cardMatchesScope(card, filter));
  return { ...graph, cards };
}

function graphStartNodes(seed) {
  const nodes = [];
  for (const card of seed.cards || []) {
    nodes.push(`memory_card:${card.id}`);
    for (const evidence of card.evidence || []) {
      if (evidence.id) nodes.push(`evidence:${evidence.id}`);
      if (evidence.sourceTraceId) nodes.push(`source_trace:${evidence.sourceTraceId}`);
    }
  }
  for (const chunk of seed.chunks || []) {
    if (chunk.id) nodes.push(`chunk:${chunk.id}`);
    if (chunk.sourceTraceId) nodes.push(`source_trace:${chunk.sourceTraceId}`);
  }
  return Array.from(new Set(nodes));
}

function graphConflicts(edges) {
  return (edges || [])
    .filter((edge) => ["contradicts", "supersedes"].includes(edge.type))
    .map((edge) => ({
      type: edge.type,
      targetId: edge.to.startsWith("memory_card:") ? edge.to.replace("memory_card:", "") : edge.to,
      targetNode: edge.to,
      reason: edge.metadata?.reason || `${edge.from} ${edge.type} ${edge.to}`,
      detectedAt: edge.createdAt,
    }));
}

function cardMatchesScope(card, filter) {
  const scopes = cardScopes(card);
  if (filter.customer && filter.deployment) {
    return scopes.some((scope) => scope.customer === slugify(filter.customer) && scope.deployment === slugify(filter.deployment));
  }
  if (filter.customer && !scopes.some((scope) => scope.customer === slugify(filter.customer))) return false;
  if (filter.deployment && !scopes.some((scope) => scope.deployment === slugify(filter.deployment))) return false;
  return true;
}

function cardScopes(card) {
  if (card.scopes?.length) {
    return card.scopes.map((scope) => ({ customer: slugify(scope.customer), deployment: scope.deployment ? slugify(scope.deployment) : "" }));
  }
  const evidenceScopes = (card.evidence || [])
    .map((evidence) => ({ customer: slugify(evidence.customer), deployment: evidence.deployment ? slugify(evidence.deployment) : "" }))
    .filter((scope) => scope.customer);
  if (evidenceScopes.length) return dedupeBy(evidenceScopes, (scope) => `${scope.customer}:${scope.deployment || ""}`);
  return (card.customers || []).map((customer) => ({ customer: slugify(customer), deployment: "" })).filter((scope) => scope.customer);
}

function expandAroundEntities(cardHits, filter, root) {
  if (!cardHits.length) return [];
  const scopes = new Set(cardHits.flatMap(entityTerms));
  if (!scopes.size) return [];
  return loadCardsFromDatabase({ status: "approved", customer: filter.customer, deployment: filter.deployment }, root).filter((card) =>
    entityTerms(card).some((term) => scopes.has(term))
  );
}

function entityTerms(card) {
  return [
    ...(card.entities?.systems || []),
    ...(card.entities?.integrations || []),
    ...(card.entities?.stakeholders || []),
    ...(card.appliesWhen || []),
  ]
    .map(slugify)
    .filter(Boolean);
}

function renderRetrievalAnswer(retrieval) {
  const cards = retrieval.cards || [];
  const chunks = retrieval.chunks || [];
  const lines = [];
  lines.push("## Direct answer");
  if (cards.length) {
    for (const card of cards.slice(0, 5)) {
      lines.push(`- ${card.claim} (${humanize(card.type)}, ${card.severity || "medium"} severity${memoryStateLabel(card)}) ${cardCitation(card)}`);
    }
  } else if (chunks.length) {
    for (const chunk of chunks.slice(0, 5)) lines.push(`- Raw trace says: ${chunk.text} [${chunk.sourceTraceId}]`);
  } else {
    lines.push("- No matching approved memory or raw trace found.");
  }

  lines.push("", "## Cited evidence");
  const evidence = cards.flatMap((card) => card.evidence || []).slice(0, 8);
  if (evidence.length) {
    for (const item of evidence) lines.push(`- ${item.quote} [${item.sourceTraceId}${item.sourceUrl ? ` ${item.sourceUrl}` : ""}]`);
  } else if (chunks.length) {
    for (const chunk of chunks.slice(0, 5)) lines.push(`- ${chunk.text} [${chunk.sourceTraceId}${chunk.url ? ` ${chunk.url}` : ""}]`);
  } else {
    lines.push("- None.");
  }

  lines.push("", "## Known conflicts");
  if (retrieval.conflicts.length) {
    for (const conflict of retrieval.conflicts.slice(0, 6)) lines.push(`- ${conflict.type}: ${conflict.reason}; target ${conflict.targetId}`);
  } else {
    lines.push("- None surfaced.");
  }

  if ((retrieval.graphExpandedCards || []).length) {
    lines.push("", "## Graph-expanded memory");
    for (const card of retrieval.graphExpandedCards.slice(0, 5)) lines.push(`- ${card.claim} (${humanize(card.type)}) ${cardCitation(card)}`);
  }

  lines.push("", "## Missing information");
  for (const item of retrieval.missingInformation) lines.push(`- ${item}`);

  lines.push("", "## Recommended FDE action");
  lines.push(`- ${retrieval.recommendedAction}`);

  lines.push("", "## Confidence");
  lines.push(`- ${retrieval.confidence}`);
  lines.push("", "## Freshness");
  lines.push(`- ${retrieval.freshness}`);
  for (const warning of lifecycleWarnings(cards).slice(0, 6)) lines.push(`- ${warning}`);
  return lines.join("\n");
}

function retrievalPromptContext(retrieval) {
  const sections = [];
  if (retrieval.cards.length) {
    sections.push(
      [
        "Approved memory cards:",
        ...retrieval.cards.slice(0, 12).map((card) =>
          [
            `[${card.id}] ${card.type}: ${card.claim}`,
            `Status: ${card.status || "approved"}; recurrence: ${card.recurrenceCount || 1}; last seen: ${card.lastSeenAt || "unknown"}`,
            `Evidence: ${(card.evidence || []).map((item) => `${item.quote} [${item.sourceTraceId}]`).join(" | ") || "none"}`,
            `Conflicts: ${(card.conflicts || []).map((item) => `${item.type} ${item.targetId}`).join(", ") || "none"}`,
          ].join("\n")
        ),
      ].join("\n\n")
    );
  }
  if ((retrieval.graphExpandedCards || []).length) {
    sections.push(
      [
        "Graph-expanded approved memory:",
        ...retrieval.graphExpandedCards
          .slice(0, 8)
          .map((card) => `[${card.id}] ${card.type}: ${card.claim}\nEvidence: ${(card.evidence || []).map((item) => `${item.quote} [${item.sourceTraceId}]`).join(" | ") || "none"}`),
      ].join("\n\n")
    );
  }
  if (retrieval.chunks.length) {
    sections.push(
      [
        "Raw trace chunks:",
        ...retrieval.chunks
          .slice(0, 12)
          .map((chunk) => `[${chunk.sourceTraceId} lines ${chunk.startLine}-${chunk.endLine}] ${chunk.tool}: ${chunk.title}\n${chunk.text}`),
      ].join("\n\n")
    );
  }
  sections.push(`Missing information: ${retrieval.missingInformation.join("; ") || "none"}`);
  sections.push(`Recommended FDE action: ${retrieval.recommendedAction}`);
  sections.push(`Confidence: ${retrieval.confidence}`);
  sections.push(`Freshness: ${retrieval.freshness}`);
  return sections.join("\n\n---\n\n");
}

function missingInformationFor(question, cards, chunks) {
  const missing = new Set();
  if (!cards.length) missing.add("No approved memory card directly answers this yet.");
  if (!chunks.length) missing.add("No raw trace chunk matched the question.");
  for (const card of cards) for (const field of card.missingFields || []) missing.add(`Missing ${humanize(field)} for ${truncate(card.claim, 80)}`);
  const lower = String(question || "").toLowerCase();
  if (lower.includes("kickoff") && !cards.some((card) => /owner|operator|stakeholder/i.test(JSON.stringify(card.entities || {})))) {
    missing.add("Kickoff owner/operator evidence is thin.");
  }
  return Array.from(missing).slice(0, 8);
}

function recommendedActionFor(question, cards, conflicts, missing) {
  if (conflicts.length) return "Review conflicting evidence before relying on this memory in a customer plan.";
  if (cards.some((card) => card.type === "integration_blocker")) return "Confirm system owner, sandbox/access path, and unblock date before scope hardens.";
  if (cards.some((card) => card.type === "operator_workaround")) return "Shadow the operator workflow and capture the workaround as explicit product/eval evidence.";
  if (cards.some((card) => card.type === "product_gap")) return "Route cited recurring gap to product with customer scope and impact.";
  if (missing.length) return "Close missing evidence with owner-tagged questions before kickoff.";
  return "Use cited memory in plan, then update card after next sync if reality changed.";
}

function confidenceFor(cards, chunks, conflicts, missing) {
  if (!cards.length && !chunks.length) return "low";
  let score = 0;
  if (cards.length) score += 2;
  if (chunks.length) score += 1;
  if (cards.some((card) => (card.evidence || []).length > 1)) score += 1;
  if (conflicts.length) score -= 2;
  if (missing.length > 2) score -= 1;
  if (score >= 3) return "high";
  if (score >= 1) return "medium";
  return "low";
}

function freshnessFor(cards, chunks) {
  const dates = [
    ...cards.map((card) => card.lastSeenAt || card.approvedAt).filter(Boolean),
    ...chunks.map((chunk) => chunk.timestamp).filter(Boolean),
  ].sort();
  const warningCount = lifecycleWarnings(cards).length;
  const base = dates.length ? `latest evidence ${dates[dates.length - 1]}` : "unknown";
  return warningCount ? `${base}; ${warningCount} memory item(s) need lifecycle review` : base;
}

function cardRankSort(a, b) {
  return (
    lifecycleWeight(b) - lifecycleWeight(a) ||
    severityWeight(b) - severityWeight(a) ||
    (b.recurrenceCount || 1) - (a.recurrenceCount || 1) ||
    String(b.lastSeenAt || "").localeCompare(String(a.lastSeenAt || "")) ||
    String(a.rank || 0) - String(b.rank || 0)
  );
}

function lifecycleWeight(card) {
  if (card.status === "confirmed_pattern") return 3;
  if (card.status === "pattern_candidate") return 2;
  if (card.status === "approved") return 1;
  if (card.status === "stale") return -1;
  if (card.status === "superseded") return -3;
  return 0;
}

function memoryStateLabel(card) {
  if (!card.status || card.status === "approved") return "";
  if (card.status === "pattern_candidate") return ", candidate pattern";
  if (card.status === "confirmed_pattern") return ", confirmed pattern";
  if (card.status === "stale") return ", needs revalidation";
  if (card.status === "superseded") return ", superseded";
  return `, ${humanize(card.status)}`;
}

function lifecycleWarnings(cards) {
  return (cards || [])
    .filter((card) => ["stale", "superseded"].includes(card.status) || (card.conflicts || []).length)
    .map((card) => {
      const conflicts = (card.conflicts || []).map((item) => `${item.type} ${item.targetId}`).join(", ");
      return `${card.id}: ${card.status || "approved"} ${conflicts ? `conflicts=${conflicts}` : ""}`.trim();
    });
}

function severityWeight(card) {
  if (card.severity === "high") return 3;
  if (card.severity === "medium") return 2;
  return 1;
}

function evidenceMarkdown(items, empty = "No evidence found yet.") {
  if (!items.length) return [`- ${empty}`];
  return items.map((item) => {
    const link = item.url ? ` ${item.url}` : "";
    return `- ${item.text} [${item.id}${link}]`;
  });
}

function cardCitation(card) {
  const evidence = (card.evidence || [])[0];
  if (!evidence) return "";
  return `[${evidence.sourceTraceId}${evidence.sourceUrl ? ` ${evidence.sourceUrl}` : ""}]`;
}

function dedupeBy(items, key) {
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

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

module.exports = {
  PATTERNS,
  SECTION_DEFS,
  createRetrievalInterface,
  evidenceMarkdown,
  hybridRetrieve,
  pickEvidence,
  relevantSources,
  renderRetrievalAnswer,
  retrievalPromptContext,
};
