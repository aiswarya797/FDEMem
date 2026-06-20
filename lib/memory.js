const fs = require("fs");
const path = require("path");
const { paths } = require("./store");
const { ensureDir, humanize, nowIso, readJson, relativeToCwd, shortHash, slugify, truncate, writeJson } = require("./util");

const TYPE_DEFS = {
  integration_blocker: {
    label: "Integration Blocker",
    owner: "FDE",
    severity: "high",
    threshold: 1,
    keywords: [
      "api",
      "access",
      "credential",
      "credentials",
      "sandbox",
      "sso",
      "saml",
      "oauth",
      "auth",
      "firewall",
      "whitelist",
      "blocked",
      "blocker",
      "waiting",
      "delay",
      "permission",
      "role",
      "on-prem",
      "integration",
    ],
  },
  deployment_risk: {
    label: "Deployment Risk",
    owner: "FDE",
    severity: "high",
    threshold: 1,
    keywords: [
      "risk",
      "assumed",
      "unknown",
      "fragile",
      "legacy",
      "custom",
      "downstream",
      "side effect",
      "scope",
      "delay",
      "not documented",
      "undocumented",
      "nobody knows",
    ],
  },
  operator_workaround: {
    label: "Operator Workaround",
    owner: "FDE",
    severity: "medium",
    threshold: 1,
    keywords: [
      "workaround",
      "spreadsheet",
      "manual",
      "operator",
      "operators",
      "personal lookup",
      "csv",
      "export",
      "override",
      "shadow",
      "hidden",
      "calls warehouse",
    ],
  },
  product_gap: {
    label: "Product Gap",
    owner: "Product",
    severity: "medium",
    threshold: 1,
    keywords: [
      "product gap",
      "gap candidate",
      "missing feature",
      "feature request",
      "platform should",
      "should support",
      "first-class",
      "product team",
      "roadmap",
      "core product",
    ],
  },
  reusable_pattern: {
    label: "Reusable Pattern",
    owner: "FDE",
    severity: "medium",
    threshold: 1,
    keywords: [
      "reusable pattern",
      "pattern",
      "reuse",
      "reusable",
      "verify",
      "before scoping",
      "first slice",
      "end-to-end",
      "playbook",
      "template",
      "primitive",
    ],
  },
  eval_criterion: {
    label: "Eval Criterion",
    owner: "FDE",
    severity: "medium",
    threshold: 1,
    keywords: [
      "eval",
      "metric",
      "ground truth",
      "acceptable",
      "correct",
      "guardrail",
      "feedback",
      "accuracy",
      "acceptance",
      "error rate",
      "review",
      "passed",
      "failed",
    ],
  },
  sales_scoping_signal: {
    label: "Sales Scoping Signal",
    owner: "Sales",
    severity: "medium",
    threshold: 1,
    keywords: [
      "sales assumed",
      "before scoping",
      "contract",
      "scope",
      "kickoff",
      "ask",
      "question",
      "pre-sales",
      "deal",
      "timeline",
    ],
  },
  customer_quirk: {
    label: "Customer Quirk",
    owner: "FDE",
    severity: "low",
    threshold: 2,
    keywords: ["requires", "customer-specific", "policy", "custom", "only", "large customers", "priority freight", "security review"],
  },
};

const SYSTEM_TERMS = [
  "netsuite",
  "business central",
  "salesforce",
  "sap",
  "epic",
  "okta",
  "azure ad",
  "google workspace",
  "jira",
  "linear",
  "slack",
  "teams",
  "postman",
  "warehouse",
  "erp",
  "crm",
];

const INTEGRATION_TERMS = [
  "sso",
  "saml",
  "oauth",
  "api",
  "firewall",
  "whitelist",
  "webhook",
  "csv",
  "spreadsheet",
  "erp",
  "crm",
  "sandbox",
  "on-prem",
];

const STAKEHOLDER_TERMS = ["sponsor", "champion", "operator", "operators", "it partner", "vendor", "approver", "sales", "fde", "product"];

function extractMemoryCandidates(sources, options = {}, root = process.cwd()) {
  initMemoryDirs(root);
  const filtered = filterSources(sources, options);
  const existing = new Set([
    ...loadCandidates({}, root).map((item) => item.fingerprint),
    ...loadCards({}, root).map((item) => item.fingerprint),
  ]);
  const candidates = [];
  let skipped = 0;
  for (const source of filtered) {
    for (const text of sourceSentences(source)) {
      const matches = matchingTypes(text).slice(0, 2);
      if (!matches.length) continue;
      for (const match of matches) {
        const candidate = buildCandidate(source, text, match.type, match.score);
        if (existing.has(candidate.fingerprint)) {
          skipped += 1;
          continue;
        }
        existing.add(candidate.fingerprint);
        writeCandidate(candidate, root);
        candidates.push(candidate);
      }
    }
  }
  const reviewPath = writeReviewFile(loadCandidates({ status: "candidate" }, root), root);
  return { created: candidates.length, skipped, reviewPath, candidates };
}

function loadCandidates(filter = {}, root = process.cwd()) {
  return readJsonDir(path.join(paths(root).memory, "candidates"), filterItems(filter));
}

function loadCards(filter = {}, root = process.cwd()) {
  return readJsonDir(path.join(paths(root).memory, "cards"), filterItems(filter));
}

function loadClusters(filter = {}, root = process.cwd()) {
  return readJsonDir(path.join(paths(root).memory, "clusters"), filterItems(filter));
}

function approveCandidate(candidate, updates = {}, root = process.cwd()) {
  initMemoryDirs(root);
  const now = nowIso();
  const nextCandidate = {
    ...candidate,
    ...updates,
    status: "approved",
    reviewedAt: now,
    approvedAt: now,
    approvedBy: updates.approvedBy || candidate.approvedBy || "local-fde",
  };
  writeCandidate(nextCandidate, root);

  const card = mergeCard(loadCards({}, root).find((item) => item.id === candidateToCard(nextCandidate).id), candidateToCard(nextCandidate));
  writeCard(card, root);
  refreshClusters(root);
  return card;
}

function rejectCandidate(candidate, root = process.cwd()) {
  const next = { ...candidate, status: "rejected", reviewedAt: nowIso() };
  writeCandidate(next, root);
  return next;
}

function refreshClusters(root = process.cwd()) {
  initMemoryDirs(root);
  const cards = loadCards({ status: "approved" }, root);
  const groups = new Map();
  for (const card of cards) {
    const key = clusterKey(card);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(card);
  }

  const dir = path.join(paths(root).memory, "clusters");
  ensureDir(dir);
  for (const file of fs.readdirSync(dir)) {
    if (file.endsWith(".json")) fs.unlinkSync(path.join(dir, file));
  }

  const clusters = [];
  for (const [key, group] of groups.entries()) {
    const cluster = buildCluster(key, group);
    clusters.push(cluster);
    writeJson(path.join(dir, `${cluster.id}.json`), cluster);
    for (const card of group) {
      const next = { ...card, patternClusterId: cluster.id, recurrenceCount: cluster.recurrenceCount };
      writeCard(next, root);
    }
  }
  return clusters.sort((a, b) => b.recurrenceCount - a.recurrenceCount || a.title.localeCompare(b.title));
}

function writePreflight(profile, root = process.cwd()) {
  initMemoryDirs(root);
  const cards = rankCards(loadCards({ status: "approved" }, root), profile);
  const out = profile.out
    ? path.resolve(profile.out)
    : path.join(paths(root).memory, "preflight", `${profileSlug(profile) || "deployment"}-preflight.md`);
  ensureDir(path.dirname(out));
  fs.writeFileSync(out, renderPreflight(profile, cards));
  return out;
}

function writeProductDigest(options = {}, root = process.cwd()) {
  initMemoryDirs(root);
  const cards = filterSince(loadCards({ status: "approved" }, root), options.since).filter((card) =>
    ["product_gap", "integration_blocker", "deployment_risk", "operator_workaround"].includes(card.type)
  );
  const ranked = cards.sort(cardSort);
  const out = options.out ? path.resolve(options.out) : path.join(paths(root).memory, "product-digest.md");
  ensureDir(path.dirname(out));
  fs.writeFileSync(out, renderDigest("Product Field Digest", ranked, productAction));
  return out;
}

function writeSalesRisks(options = {}, root = process.cwd()) {
  initMemoryDirs(root);
  const cards = rankCards(
    loadCards({ status: "approved" }, root).filter((card) =>
      ["sales_scoping_signal", "integration_blocker", "deployment_risk", "eval_criterion"].includes(card.type)
    ),
    options
  );
  const out = options.out ? path.resolve(options.out) : path.join(paths(root).memory, "sales-risks.md");
  ensureDir(path.dirname(out));
  fs.writeFileSync(out, renderDigest("Sales Scoping Risks", cards, salesAction));
  return out;
}

function writeMemoryPatterns(options = {}, root = process.cwd()) {
  const clusters = refreshClusters(root).filter((cluster) => matchProfile(cluster, options) > 0 || !hasProfileTerms(options));
  const out = path.join(paths(root).memory, "patterns", "index.md");
  ensureDir(path.dirname(out));
  const lines = ["# Deployment Memory Patterns", "", "Approved memory clusters from reviewed field evidence.", ""];
  if (!clusters.length) {
    lines.push("No approved patterns yet. Run `fieldmemo extract` and `fieldmemo review --approve-all` first.");
  } else {
    for (const cluster of clusters) {
      lines.push(`## ${cluster.title}`);
      lines.push("");
      lines.push(`- Type: ${humanize(cluster.type)}`);
      lines.push(`- Recurrence: ${cluster.recurrenceCount}`);
      lines.push(`- Customers: ${cluster.customers.join(", ") || "unknown"}`);
      lines.push(`- Summary: ${cluster.summary}`);
      lines.push("");
      lines.push("Recommended actions:");
      for (const action of cluster.recommendedActions) lines.push(`- ${action}`);
      lines.push("");
    }
  }
  fs.writeFileSync(out, `${lines.join("\n").trim()}\n`);
  return out;
}

function writeMemoryGaps(options = {}, root = process.cwd()) {
  const cards = rankCards(loadCards({ status: "approved", type: "product_gap" }, root), options);
  const out = path.join(paths(root).memory, "gaps.md");
  ensureDir(path.dirname(out));
  fs.writeFileSync(out, renderDigest("Product-Gap Signals", cards, productAction));
  return out;
}

function memoryStats(root = process.cwd()) {
  return {
    candidates: loadCandidates({}, root).length,
    pendingCandidates: loadCandidates({ status: "candidate" }, root).length,
    cards: loadCards({ status: "approved" }, root).length,
    clusters: loadClusters({}, root).length,
  };
}

function initMemoryDirs(root = process.cwd()) {
  const base = paths(root).memory;
  ["candidates", "cards", "clusters", "patterns", "preflight"].forEach((name) => ensureDir(path.join(base, name)));
}

function writeCandidate(candidate, root = process.cwd()) {
  const dir = path.join(paths(root).memory, "candidates");
  ensureDir(dir);
  writeJson(path.join(dir, `${candidate.id}.json`), candidate);
}

function writeCard(card, root = process.cwd()) {
  const dir = path.join(paths(root).memory, "cards");
  ensureDir(dir);
  writeJson(path.join(dir, `${card.id}.json`), card);
  fs.writeFileSync(path.join(dir, `${card.id}.md`), renderCardMarkdown(card));
}

function readJsonDir(dir, predicate = () => true) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((file) => file.endsWith(".json"))
    .sort()
    .map((file) => readJson(path.join(dir, file), null))
    .filter(Boolean)
    .filter(predicate);
}

function filterItems(filter) {
  return (item) => {
    if (filter.status && item.status !== filter.status) return false;
    if (filter.type && item.type !== filter.type) return false;
    if (filter.customer) {
      const customer = slugify(filter.customer);
      const customers = item.customers || [item.customer].filter(Boolean);
      if (!customers.map(slugify).includes(customer)) return false;
    }
    if (filter.deployment) {
      const deployment = slugify(filter.deployment);
      const deployments = item.deployments || [item.deployment].filter(Boolean);
      if (!deployments.map(slugify).includes(deployment)) return false;
    }
    return true;
  };
}

function filterSources(sources, options) {
  return sources.filter((source) => {
    if (options.customer && slugify(source.customer) !== slugify(options.customer)) return false;
    if (options.deployment && slugify(source.deployment) !== slugify(options.deployment)) return false;
    return true;
  });
}

function sourceSentences(source) {
  const out = [];
  for (const raw of String(source.body || "").split(/\n/)) {
    const line = raw.replace(/^\s*[-*#>]+\s*/, "").trim();
    if (!line || line.startsWith("---") || line === "{" || line === "}") continue;
    const parts = line.length > 280 ? line.split(/(?<=[.!?])\s+/) : [line];
    for (const part of parts) {
      const text = part.trim();
      if (text.length > 20) out.push(text);
    }
  }
  return out;
}

function matchingTypes(text) {
  return Object.entries(TYPE_DEFS)
    .map(([type, def]) => ({ type, score: keywordScore(text, def.keywords) }))
    .filter((match) => match.score >= TYPE_DEFS[match.type].threshold)
    .sort((a, b) => b.score - a.score || a.type.localeCompare(b.type));
}

function keywordScore(text, keywords) {
  const lower = String(text || "").toLowerCase();
  let score = 0;
  for (const keyword of keywords) {
    const raw = keyword.toLowerCase();
    if (raw.includes(" ")) {
      if (lower.includes(raw)) score += 2;
    } else if (new RegExp(`\\b${escapeRegExp(raw)}\\b`).test(lower)) {
      score += 1;
    }
  }
  return score;
}

function buildCandidate(source, text, type, score) {
  const clean = cleanClaim(text);
  const evidence = {
    id: `E${shortHash(`${source.id}:${clean}`)}`,
    sourceTraceId: source.id,
    quote: truncate(clean, 360),
    customer: source.customer,
    deployment: source.deployment || null,
    timestamp: source.timestamp || null,
    sourceUrl: source.url || null,
    sourceFile: source.file ? relativeToCwd(source.file) : null,
    tool: source.tool,
    title: source.title,
    confidence: Number(Math.min(0.95, 0.45 + score * 0.12).toFixed(2)),
  };
  const entities = extractEntities(`${source.title}\n${clean}`);
  const appliesWhen = Array.from(new Set([...(source.tags || []), ...entities.systems, ...entities.integrations, type].map(slugify).filter(Boolean)));
  const fingerprint = shortHash(`${type}:${source.customer}:${source.deployment || ""}:${canonical(clean)}`);
  const id = `C${fingerprint}`;
  return {
    id,
    type,
    claim: clean,
    evidenceIds: [evidence.id],
    evidence: [evidence],
    customer: source.customer,
    deployment: source.deployment || null,
    entities,
    appliesWhen,
    severity: TYPE_DEFS[type].severity,
    suggestedOwner: TYPE_DEFS[type].owner,
    confidence: evidence.confidence,
    status: "candidate",
    fingerprint,
    edges: candidateEdges(id, evidence, entities, type),
    createdAt: nowIso(),
  };
}

function candidateToCard(candidate) {
  const id = `M${shortHash(`${candidate.type}:${canonical(candidate.claim)}`)}`;
  const evidence = candidate.evidence || [];
  return {
    id,
    type: candidate.type,
    claim: candidate.claim,
    evidenceIds: evidence.map((item) => item.id),
    evidence,
    customers: Array.from(new Set([candidate.customer].filter(Boolean))),
    deployments: Array.from(new Set([candidate.deployment].filter(Boolean))),
    entities: candidate.entities || {},
    appliesWhen: candidate.appliesWhen || [],
    severity: candidate.severity || TYPE_DEFS[candidate.type]?.severity || "medium",
    owner: candidate.owner || candidate.suggestedOwner || TYPE_DEFS[candidate.type]?.owner || "FDE",
    status: "approved",
    approvedBy: candidate.approvedBy || "local-fde",
    approvedAt: candidate.approvedAt || nowIso(),
    lastSeenAt: newestEvidenceDate(evidence) || candidate.createdAt || nowIso(),
    recurrenceCount: 1,
    fingerprint: candidate.fingerprint,
    edges: cardEdges(id, candidate),
  };
}

function mergeCard(existing, next) {
  if (!existing) return next;
  return {
    ...existing,
    ...next,
    evidence: uniqueBy([...(existing.evidence || []), ...(next.evidence || [])], "id"),
    evidenceIds: unique([...(existing.evidenceIds || []), ...(next.evidenceIds || [])]),
    customers: unique([...(existing.customers || []), ...(next.customers || [])]),
    deployments: unique([...(existing.deployments || []), ...(next.deployments || [])]),
    appliesWhen: unique([...(existing.appliesWhen || []), ...(next.appliesWhen || [])]),
    entities: {
      systems: unique([...(existing.entities?.systems || []), ...(next.entities?.systems || [])]),
      integrations: unique([...(existing.entities?.integrations || []), ...(next.entities?.integrations || [])]),
      stakeholders: unique([...(existing.entities?.stakeholders || []), ...(next.entities?.stakeholders || [])]),
    },
    approvedAt: existing.approvedAt || next.approvedAt,
    lastSeenAt: newest([existing.lastSeenAt, next.lastSeenAt, existing.approvedAt, next.approvedAt]),
    edges: uniqueBy([...(existing.edges || []), ...(next.edges || [])], (edge) => `${edge.from}:${edge.type}:${edge.to}`),
  };
}

function candidateEdges(candidateId, evidence, entities, type) {
  const edges = [{ from: `evidence:${evidence.id}`, type: "evidence_for", to: `candidate:${candidateId}` }];
  for (const system of entities.systems || []) edges.push({ from: `candidate:${candidateId}`, type: "applies_when", to: `system:${slugify(system)}` });
  for (const integration of entities.integrations || []) {
    edges.push({ from: `candidate:${candidateId}`, type: "applies_when", to: `integration:${slugify(integration)}` });
  }
  edges.push({ from: `candidate:${candidateId}`, type: "classified_as", to: `memory_type:${type}` });
  return edges;
}

function cardEdges(cardId, candidate) {
  const edges = [{ from: `candidate:${candidate.id}`, type: "approved_as", to: `memory_card:${cardId}` }];
  for (const evidence of candidate.evidence || []) edges.push({ from: `evidence:${evidence.id}`, type: "evidence_for", to: `memory_card:${cardId}` });
  for (const customer of [candidate.customer].filter(Boolean)) edges.push({ from: `memory_card:${cardId}`, type: "repeated_in", to: `customer:${slugify(customer)}` });
  return edges;
}

function buildCluster(key, cards) {
  const first = cards[0];
  const customers = unique(cards.flatMap((card) => card.customers || []));
  const systems = unique(cards.flatMap((card) => card.entities?.systems || []));
  const integrations = unique(cards.flatMap((card) => card.entities?.integrations || []));
  const id = `P${shortHash(key)}`;
  return {
    id,
    key,
    type: first.type,
    title: clusterTitle(first.type, systems, integrations, key),
    summary: summarizeCluster(cards),
    memoryCardIds: cards.map((card) => card.id),
    customers,
    systems,
    integrations,
    recurrenceCount: Math.max(customers.length, cards.length),
    firstSeenAt: oldest(cards.map((card) => card.approvedAt)),
    lastSeenAt: newest(cards.map((card) => card.lastSeenAt || card.approvedAt)),
    recommendedActions: recommendedActions(first.type, systems, integrations),
  };
}

function clusterKey(card) {
  const systems = (card.entities?.systems || []).map(slugify).filter(Boolean);
  const integrations = (card.entities?.integrations || []).map(slugify).filter(Boolean);
  const anchor = [...systems, ...integrations].slice(0, 3);
  if (anchor.length) return `${card.type}:${anchor.join(":")}`;
  return `${card.type}:${topTerms(card.claim, 3).join(":") || "general"}`;
}

function clusterTitle(type, systems, integrations, key) {
  const anchors = [...systems, ...integrations].filter(Boolean).slice(0, 3);
  if (anchors.length) return `${anchors.map(humanize).join(" / ")} ${humanize(type)}`;
  return humanize(key.replace(`${type}:`, `${type}: `));
}

function summarizeCluster(cards) {
  const first = cards[0];
  const customers = unique(cards.flatMap((card) => card.customers || []));
  return `${first.claim} Seen in ${Math.max(customers.length, cards.length)} approved memory card(s).`;
}

function recommendedActions(type, systems, integrations) {
  const target = [...systems, ...integrations].filter(Boolean).join(" / ") || "this area";
  if (type === "product_gap") return [`Triage whether ${target} should become product primitive or default behavior.`];
  if (type === "integration_blocker") return [`Add ${target} ownership, access, and sandbox checks to kickoff.`];
  if (type === "operator_workaround") return [`Validate operator reality for ${target} before trusting sponsor summary.`];
  if (type === "eval_criterion") return [`Define success metrics and feedback path before real-data pilot.`];
  if (type === "sales_scoping_signal") return [`Ask sales to capture ${target} risk before scope hardens.`];
  if (type === "reusable_pattern") return [`Reuse this pattern in matching deployments and mark customer-specific parts.`];
  return [`Review with FDE and route to the team that can prevent repeat work.`];
}

function rankCards(cards, profile = {}) {
  const hasTerms = hasProfileTerms(profile);
  return cards
    .map((card) => ({ card, score: hasTerms ? matchProfile(card, profile) : 1 }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || cardSort(a.card, b.card))
    .map((item) => item.card);
}

function matchProfile(item, profile = {}) {
  const terms = profileTerms(profile);
  if (!terms.length) return 1;
  const haystack = [
    item.claim,
    item.title,
    item.summary,
    item.type,
    ...(item.customers || []),
    ...(item.systems || []),
    ...(item.integrations || []),
    ...(item.appliesWhen || []),
    ...(item.entities?.systems || []),
    ...(item.entities?.integrations || []),
    ...(item.entities?.stakeholders || []),
  ]
    .join(" ")
    .toLowerCase();
  let score = 0;
  for (const term of terms) {
    if (haystack.includes(term)) score += 3;
    else {
      for (const token of term.split(/[^a-z0-9]+/).filter((part) => part.length > 2)) {
        if (haystack.includes(token)) score += 1;
      }
    }
  }
  if (item.recurrenceCount) score += Math.min(4, item.recurrenceCount);
  if (item.severity === "high") score += 2;
  return score;
}

function renderPreflight(profile, cards) {
  const lines = ["# Deployment Preflight", "", `Generated: ${nowIso()}`, "", "## Profile", ""];
  for (const [key, value] of Object.entries(profile)) {
    if (value && key !== "out") lines.push(`- ${humanize(key)}: ${value}`);
  }
  if (lines[lines.length - 1] !== "") lines.push("");
  lines.push("## Watch First", "");
  if (!cards.length) {
    lines.push("No approved matching memory yet. Run `fieldmemo extract` and `fieldmemo review` after prior deployments.");
  } else {
    for (const card of cards.slice(0, 12)) {
      lines.push(`- ${card.claim} (${humanize(card.type)}, recurrence ${card.recurrenceCount || 1}) ${cardCitation(card)}`);
    }
  }
  lines.push("", "## Questions Before Kickoff", "");
  for (const question of preflightQuestions(cards).slice(0, 12)) lines.push(`- ${question}`);
  lines.push("", "## Product And Sales Signals", "");
  const routed = cards.filter((card) => ["product_gap", "sales_scoping_signal", "integration_blocker"].includes(card.type)).slice(0, 8);
  if (!routed.length) lines.push("- No routed signals yet.");
  for (const card of routed) lines.push(`- ${humanize(card.owner)}: ${card.claim} ${cardCitation(card)}`);
  return `${lines.join("\n").trim()}\n`;
}

function renderDigest(title, cards, actionFn) {
  const lines = [`# ${title}`, "", `Generated: ${nowIso()}`, ""];
  if (!cards.length) {
    lines.push("No approved memory found yet.");
  } else {
    for (const card of cards.slice(0, 40)) {
      lines.push(`## ${humanize(card.type)}: ${truncate(card.claim, 90)}`);
      lines.push("");
      lines.push(`- Claim: ${card.claim}`);
      lines.push(`- Customers: ${(card.customers || []).join(", ") || "unknown"}`);
      lines.push(`- Recurrence: ${card.recurrenceCount || 1}`);
      lines.push(`- Owner: ${card.owner || "FDE"}`);
      lines.push(`- Action: ${actionFn(card)}`);
      lines.push(`- Evidence: ${cardCitation(card) || "none"}`);
      lines.push("");
    }
  }
  return `${lines.join("\n").trim()}\n`;
}

function renderCardMarkdown(card) {
  const lines = [`# ${card.claim}`, "", `Type: ${humanize(card.type)}`, `Owner: ${card.owner}`, `Status: ${card.status}`, `Recurrence: ${card.recurrenceCount || 1}`, ""];
  lines.push("## Applies When", "");
  if ((card.appliesWhen || []).length) for (const item of card.appliesWhen) lines.push(`- ${item}`);
  else lines.push("- unknown");
  lines.push("", "## Evidence", "");
  for (const evidence of card.evidence || []) lines.push(`- ${evidence.quote} [${evidence.sourceTraceId}${evidence.sourceUrl ? ` ${evidence.sourceUrl}` : ""}]`);
  return `${lines.join("\n").trim()}\n`;
}

function writeReviewFile(candidates, root) {
  const out = path.join(paths(root).memory, "review.md");
  ensureDir(path.dirname(out));
  const lines = ["# Field Memory Review Queue", "", "Approve only claims worth sharing across deployments.", ""];
  const pending = candidates.filter((item) => item.status === "candidate");
  if (!pending.length) lines.push("No pending candidates.");
  for (const candidate of pending) {
    lines.push(`## ${candidate.id} ${humanize(candidate.type)}`);
    lines.push("");
    lines.push(`- Claim: ${candidate.claim}`);
    lines.push(`- Customer: ${candidate.customer}`);
    if (candidate.deployment) lines.push(`- Deployment: ${candidate.deployment}`);
    lines.push(`- Owner: ${candidate.suggestedOwner}`);
    lines.push(`- Confidence: ${candidate.confidence}`);
    for (const evidence of candidate.evidence || []) lines.push(`- Evidence: ${evidence.quote} [${evidence.sourceTraceId}]`);
    lines.push("");
  }
  fs.writeFileSync(out, `${lines.join("\n").trim()}\n`);
  return out;
}

function preflightQuestions(cards) {
  const questions = new Set();
  for (const card of cards) {
    const systems = (card.entities?.systems || []).join(" / ") || "the target systems";
    if (card.type === "integration_blocker") questions.add(`Who owns ${systems} access, sandbox data, and unblock timeline?`);
    else if (card.type === "operator_workaround") questions.add(`Which operator can show the real workaround behind: ${truncate(card.claim, 90)}?`);
    else if (card.type === "eval_criterion") questions.add(`What exact eval metric and feedback loop prove this deployment works?`);
    else if (card.type === "sales_scoping_signal") questions.add(`Did sales validate this before kickoff: ${truncate(card.claim, 90)}?`);
    else if (card.type === "product_gap") questions.add(`Is this a one-off gap or repeated product primitive need: ${truncate(card.claim, 90)}?`);
  }
  if (!questions.size) {
    questions.add("Who is the operator, not just the champion?");
    questions.add("Which integration owner can unblock access in week one?");
    questions.add("What first end-to-end slice can run on real data?");
  }
  return Array.from(questions);
}

function productAction(card) {
  if (card.type === "product_gap") return "Triage as product-gap evidence; check whether recurrence justifies a roadmap primitive.";
  if (card.type === "operator_workaround") return "Inspect whether workaround should become product-supported workflow.";
  if (card.type === "integration_blocker") return "Check whether product can preflight or validate this integration earlier.";
  return "Review evidence and decide whether this is product-owned or deployment-owned.";
}

function salesAction(card) {
  if (card.type === "integration_blocker") return "Ask owner/access/timeline questions before scope hardens.";
  if (card.type === "eval_criterion") return "Confirm success metric before pilot commitment.";
  if (card.type === "sales_scoping_signal") return "Add this to sales discovery.";
  return "Flag for kickoff risk review.";
}

function cardCitation(card) {
  const evidence = (card.evidence || [])[0];
  if (!evidence) return "";
  const source = evidence.sourceUrl ? ` ${evidence.sourceUrl}` : "";
  return `[${evidence.sourceTraceId}${source}]`;
}

function filterSince(cards, since) {
  if (!since) return cards;
  const match = String(since).match(/^(\d+)d$/);
  if (!match) return cards;
  const cutoff = Date.now() - Number(match[1]) * 24 * 60 * 60 * 1000;
  return cards.filter((card) => Date.parse(card.lastSeenAt || card.approvedAt || 0) >= cutoff);
}

function cardSort(a, b) {
  return (b.recurrenceCount || 1) - (a.recurrenceCount || 1) || String(b.lastSeenAt || "").localeCompare(String(a.lastSeenAt || ""));
}

function profileTerms(profile = {}) {
  return [profile.customer, profile.segment, profile.integration, profile.system, profile.deployment, profile.query]
    .filter(Boolean)
    .map((item) => String(item).toLowerCase());
}

function hasProfileTerms(profile = {}) {
  return profileTerms(profile).length > 0;
}

function profileSlug(profile = {}) {
  return slugify([profile.customer, profile.segment, profile.integration, profile.system, profile.deployment].filter(Boolean).join("-"));
}

function extractEntities(text) {
  const lower = String(text || "").toLowerCase();
  return {
    systems: SYSTEM_TERMS.filter((term) => lower.includes(term)),
    integrations: INTEGRATION_TERMS.filter((term) => lower.includes(term)),
    stakeholders: STAKEHOLDER_TERMS.filter((term) => lower.includes(term)),
  };
}

function cleanClaim(text) {
  return String(text || "")
    .replace(/^\s*(risk|product gap candidate|product gap|reusable pattern|eval|question|hidden workaround|workaround|guardrail)\s*:\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function canonical(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function topTerms(text, limit) {
  const stop = new Set(["the", "and", "for", "with", "that", "this", "from", "into", "should", "would", "could", "need", "needs"]);
  return String(text || "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 3 && !stop.has(word))
    .slice(0, limit);
}

function unique(items) {
  return Array.from(new Set(items.filter(Boolean)));
}

function uniqueBy(items, key) {
  const seen = new Set();
  const out = [];
  for (const item of items.filter(Boolean)) {
    const value = typeof key === "function" ? key(item) : item[key];
    if (seen.has(value)) continue;
    seen.add(value);
    out.push(item);
  }
  return out;
}

function newestEvidenceDate(evidence) {
  return newest((evidence || []).map((item) => item.timestamp).filter(Boolean));
}

function newest(items) {
  return items.filter(Boolean).sort().slice(-1)[0] || null;
}

function oldest(items) {
  return items.filter(Boolean).sort()[0] || null;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

module.exports = {
  TYPE_DEFS,
  approveCandidate,
  extractMemoryCandidates,
  loadCandidates,
  loadCards,
  loadClusters,
  memoryStats,
  refreshClusters,
  rejectCandidate,
  writeMemoryGaps,
  writeMemoryPatterns,
  writePreflight,
  writeProductDigest,
  writeSalesRisks,
};
