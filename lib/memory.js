const fs = require("fs");
const path = require("path");
const { loadSources, paths } = require("./store");
const { ensureDir, humanize, nowIso, readJson, relativeToCwd, shortHash, slugify, truncate, writeJson } = require("./util");
const {
  databaseReady,
  loadCardsFromDatabase,
  loadCandidatesFromDatabase,
  loadClustersFromDatabase,
  replacePatternClusters,
  upsertCandidate,
  upsertCard,
  validateEvidenceSources,
} = require("./db");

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
  stakeholder_fact: {
    label: "Stakeholder Fact",
    owner: "FDE",
    severity: "low",
    threshold: 2,
    keywords: ["sponsor", "champion", "operator", "it partner", "approver", "owner", "stakeholder", "decision maker", "vendor"],
  },
  workflow_fact: {
    label: "Workflow Fact",
    owner: "FDE",
    severity: "low",
    threshold: 2,
    keywords: ["workflow", "process", "handoff", "approval route", "step", "operator checks", "exception", "queue", "triage"],
  },
  decision: {
    label: "Decision",
    owner: "FDE",
    severity: "medium",
    threshold: 1,
    keywords: ["decided", "decision", "agreed", "chose", "will use", "signed off", "approved", "go with"],
  },
  open_question: {
    label: "Open Question",
    owner: "FDE",
    severity: "medium",
    threshold: 1,
    keywords: ["open question", "unknown", "needs answer", "tbd", "unclear", "question", "who owns", "whether"],
  },
  mitigation: {
    label: "Mitigation",
    owner: "FDE",
    severity: "medium",
    threshold: 1,
    keywords: ["mitigation", "fallback", "workaround", "unblocked", "resolved", "approved", "now supports", "plan b", "temporary"],
  },
};

const APPROVED_MEMORY_STATUSES = new Set(["approved", "pattern_candidate", "confirmed_pattern", "stale", "superseded"]);
const PATTERN_STATUSES = new Set(["pattern_candidate", "confirmed_pattern"]);
const HIGH_RISK_REVALIDATION_DAYS = 90;
const TYPE_PRIORITY = {
  sales_scoping_signal: 9,
  product_gap: 8,
  integration_blocker: 7,
  eval_criterion: 6,
  operator_workaround: 5,
  mitigation: 5,
  deployment_risk: 4,
  open_question: 4,
  reusable_pattern: 3,
  stakeholder_fact: 1,
  workflow_fact: 1,
  customer_quirk: 1,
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
  const knownItems = [...loadCandidates({}, root), ...loadCards({}, root)];
  const existing = new Set(knownItems.map((item) => item.fingerprint).filter(Boolean));
  const candidates = [];
  let skipped = 0;
  for (const source of filtered) {
    for (const text of sourceSentences(source)) {
      const matches = matchingTypes(text).slice(0, 1);
      if (!matches.length) continue;
      for (const match of matches) {
        const candidate = attachConflicts(buildCandidate(source, text, match.type, match.score), knownItems);
        if (!candidateWorthWriting(candidate)) {
          skipped += 1;
          continue;
        }
        if (existing.has(candidate.fingerprint)) {
          skipped += 1;
          continue;
        }
        existing.add(candidate.fingerprint);
        knownItems.push(candidate);
        writeCandidate(candidate, root);
        candidates.push(candidate);
      }
    }
  }
  const reviewPath = writeReviewFile(loadCandidates({ status: "candidate" }, root), root);
  return { created: candidates.length, skipped, reviewPath, candidates };
}

function loadCandidates(filter = {}, root = process.cwd()) {
  const fromDatabase = loadCandidatesFromDatabase(filter, root);
  if (databaseReady(root)) return fromDatabase;
  return readJsonDir(path.join(paths(root).memory, "candidates"), filterItems(filter));
}

function loadCards(filter = {}, root = process.cwd()) {
  const fromDatabase = loadCardsFromDatabase(filter, root);
  if (databaseReady(root)) return fromDatabase;
  return readJsonDir(path.join(paths(root).memory, "cards"), filterItems(filter));
}

function loadClusters(filter = {}, root = process.cwd()) {
  const fromDatabase = loadClustersFromDatabase(filter, root);
  if (databaseReady(root)) return fromDatabase;
  return readJsonDir(path.join(paths(root).memory, "clusters"), filterItems(filter));
}

function approveCandidate(candidate, updates = {}, root = process.cwd()) {
  initMemoryDirs(root);
  assertCandidateEvidence(candidate, root);
  const now = nowIso();
  const nextCandidate = {
    ...candidate,
    ...updates,
    status: "approved",
    reviewedAt: now,
    approvedAt: now,
    approvedBy: updates.approvedBy || candidate.approvedBy || "local-fde",
    reviewMetadata: reviewMetadataFor(candidate, updates),
  };
  writeCandidate(nextCandidate, root);

  const card = mergeCard(loadCards({}, root).find((item) => item.id === candidateToCard(nextCandidate).id), candidateToCard(nextCandidate));
  writeCard(card, root);
  transitionConflictedCards(nextCandidate, card, root);
  refreshClusters(root);
  return card;
}

function markLocalOnlyCandidate(candidate, updates = {}, root = process.cwd()) {
  const next = {
    ...candidate,
    ...updates,
    status: "local_only",
    reviewedAt: nowIso(),
    reviewMetadata: reviewMetadataFor(candidate, updates),
  };
  writeCandidate(next, root);
  return next;
}

function rejectCandidate(candidate, root = process.cwd()) {
  const next = { ...candidate, status: "rejected", reviewedAt: nowIso() };
  writeCandidate(next, root);
  return next;
}

function transitionConflictedCards(candidate, approvedCard, root = process.cwd()) {
  for (const conflict of candidate.conflicts || []) {
    if (conflict.type !== "supersedes" || !String(conflict.targetNode || "").startsWith("memory_card:")) continue;
    const target = loadCards({}, root).find((card) => card.id === conflict.targetId);
    if (!target || target.status === "superseded") continue;
    const reverse = {
      type: "superseded_by",
      targetId: approvedCard.id,
      targetNode: `memory_card:${approvedCard.id}`,
      targetClaim: approvedCard.claim,
      reason: conflict.reason || `Superseded by newer approved evidence: ${approvedCard.claim}`,
      detectedAt: conflict.detectedAt || nowIso(),
    };
    writeCard(
      {
        ...target,
        status: "superseded",
        conflicts: uniqueBy([...(target.conflicts || []), reverse], (item) => `${item.type}:${item.targetId}:${item.reason}`),
      },
      root
    );
  }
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
      const next = {
        ...card,
        patternClusterId: cluster.id,
        recurrenceCount: cluster.recurrenceCount,
        status: memoryLifecycleStatus(card, cluster),
      };
      writeCard(next, root);
    }
  }
  replacePatternClusters(clusters, root);
  return clusters.sort((a, b) => b.recurrenceCount - a.recurrenceCount || a.title.localeCompare(b.title));
}

function memoryLifecycleStatus(card, cluster) {
  if (card.status === "superseded") return "superseded";
  if (needsRevalidation(card)) return "stale";
  if (cluster.maturity === "confirmed_pattern") return "confirmed_pattern";
  if (cluster.maturity === "pattern_candidate") return "pattern_candidate";
  return "approved";
}

function writePreflight(profile, root = process.cwd()) {
  initMemoryDirs(root);
  const cards = rankCards(loadCards({ status: "approved" }, root), profile);
  const candidates = artifactCandidates("preflight", loadCandidates({ status: "candidate" }, root), profile);
  const sources = loadProfileSources(profile, root);
  const out = profile.out
    ? path.resolve(profile.out)
    : path.join(paths(root).memory, "preflight", `${profileSlug(profile) || "deployment"}-preflight.md`);
  ensureDir(path.dirname(out));
  fs.writeFileSync(out, renderPreflight(profile, cards, candidates, sources));
  return out;
}

function writeProductDigest(options = {}, root = process.cwd()) {
  initMemoryDirs(root);
  const cards = filterSince(loadCards({ status: "approved" }, root), options.since).filter((card) =>
    ["product_gap", "integration_blocker", "deployment_risk", "operator_workaround"].includes(card.type)
  ).filter((card) => productDigestAllowed(card, options));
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

function writeChangesDigest(options = {}, root = process.cwd()) {
  initMemoryDirs(root);
  const state = options.all ? null : loadChangesState(root);
  const key = changesStateKey(options);
  const lastRenderedAt = state?.[key]?.lastRenderedAt || null;
  let candidates = artifactCandidates("changes", loadCandidates({ status: "candidate" }, root), options);
  if (!options.all && lastRenderedAt) {
    candidates = candidates.filter((candidate) => String(candidate.createdAt || "") > String(lastRenderedAt));
  }
  const renderOptions = {
    ...options,
    noDeltaSinceLastDigest: !options.all && Boolean(lastRenderedAt) && !candidates.length && !options.noRecentChanges,
  };
  const out = options.out
    ? path.resolve(options.out)
    : path.join(paths(root).memory, "changes", `${profileSlug(options) || "deployment"}-changes.md`);
  ensureDir(path.dirname(out));
  fs.writeFileSync(out, renderChangesDigest(renderOptions, candidates));
  if (!options.all) saveChangesState(root, key, { lastRenderedAt: nowIso(), candidateIds: candidates.map((candidate) => candidate.id) });
  return out;
}

function loadChangesState(root) {
  return readJson(changesStatePath(root), {});
}

function saveChangesState(root, key, value) {
  const file = changesStatePath(root);
  ensureDir(path.dirname(file));
  const state = loadChangesState(root);
  state[key] = value;
  writeJson(file, state);
}

function changesStatePath(root) {
  return path.join(paths(root).configDir, "changes-state.json");
}

function changesStateKey(profile = {}) {
  return profileSlug(profile) || "deployment";
}

function writeMemoryPatterns(options = {}, root = process.cwd()) {
  const clusters = refreshClusters(root)
    .filter((cluster) => (cluster.recurrenceCount || 1) >= Number(options.minRecurrence || 2))
    .filter((cluster) => matchProfile(cluster, options) > 0 || !hasProfileTerms(options));
  const out = path.join(paths(root).memory, "patterns", "index.md");
  ensureDir(path.dirname(out));
  const lines = ["# Repeated Deployment Patterns", "", "Repeated approved memory clusters from reviewed field evidence.", ""];
  if (!clusters.length) {
    lines.push("No confirmed repeated patterns yet. Use `fieldmemo lessons` for local deployment lessons.");
  } else {
    for (const cluster of clusters) {
      lines.push(`## ${patternTitleLabel(cluster, options)}`);
      lines.push("");
      lines.push(`- Type: ${humanize(cluster.type)}`);
      lines.push(`- Maturity: ${humanize(cluster.maturity || "pattern_candidate")}`);
      lines.push(`- Recurrence: ${cluster.recurrenceCount}`);
      lines.push(`- Customers: ${patternCustomersLabel(cluster.customers || [], options)}`);
      lines.push(`- Summary: ${patternSummaryLabel(cluster, options)}`);
      lines.push("");
      lines.push("Recommended actions:");
      for (const action of cluster.recommendedActions) lines.push(`- ${action}`);
      lines.push("");
    }
  }
  fs.writeFileSync(out, `${lines.join("\n").trim()}\n`);
  return out;
}

function writeMemoryLessons(options = {}, root = process.cwd()) {
  initMemoryDirs(root);
  const cards = rankCards(loadCards({ status: "approved" }, root), options).filter((card) => (card.recurrenceCount || 1) <= 1);
  const out = path.join(paths(root).memory, "lessons", "index.md");
  ensureDir(path.dirname(out));
  const lines = ["# Local Deployment Lessons", "", "Approved single-deployment lessons. These are useful locally but are not confirmed cross-customer patterns yet.", ""];
  if (!cards.length) {
    lines.push("No local lessons yet. Run `fieldmemo review --for preflight` after importing deployment traces.");
  } else {
    for (const card of cards.slice(0, 40)) {
      lines.push(`## ${humanize(card.type)}: ${truncate(card.claim, 90)}`);
      lines.push("");
      lines.push(`- Claim: ${card.claim}`);
      lines.push(`- Status: ${humanize(card.status || "approved")}`);
      lines.push(`- Customers: ${(card.customers || []).join(", ") || "unknown"}`);
      lines.push(`- Owner: ${card.owner || "FDE"}`);
      lines.push(`- Evidence: ${cardCitation(card) || "none"}`);
      lines.push(`- Promotion: needs recurrence across another deployment or reviewer confirmation before becoming a pattern.`);
      lines.push("");
    }
  }
  fs.writeFileSync(out, `${lines.join("\n").trim()}\n`);
  return out;
}

function patternCustomersLabel(customers, options = {}) {
  const list = customers.filter(Boolean);
  if (!list.length) return "unknown";
  if (options.showCustomers || options.customer) return list.join(", ");
  if (list.length === 1) return "1 customer";
  return `${list.length} customers (names hidden)`;
}

function patternTitleLabel(cluster, options = {}) {
  if (options.showCustomers || options.customer) return cluster.title;
  return anonymizeCustomerNames(cluster.title, cluster.customers || []);
}

function patternSummaryLabel(cluster, options = {}) {
  if (options.showCustomers || options.customer) return cluster.summary;
  return anonymizeCustomerNames(cluster.summary, cluster.customers || []);
}

function anonymizeCustomerNames(text, customers) {
  let out = String(text || "");
  for (const customer of customers || []) {
    const slug = slugify(customer);
    const variants = [
      customer,
      humanize(customer),
      slug.replace(/-/g, " "),
      slug.replace(/-/g, ":"),
      slug.replace(/-/g, "-"),
    ].filter(Boolean);
    for (const variant of variants) {
      out = out.replace(new RegExp(escapeRegExp(variant), "gi"), "customer");
    }
  }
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
  ["candidates", "cards", "clusters", "patterns", "lessons", "preflight", "changes"].forEach((name) => ensureDir(path.join(base, name)));
}

function writeCandidate(candidate, root = process.cwd()) {
  const dir = path.join(paths(root).memory, "candidates");
  ensureDir(dir);
  upsertCandidate(candidate, root);
  writeJson(path.join(dir, `${candidate.id}.json`), candidate);
}

function writeCard(card, root = process.cwd()) {
  const dir = path.join(paths(root).memory, "cards");
  ensureDir(dir);
  const saved = upsertCard(card, root);
  const next = { ...card, version: saved.version };
  writeJson(path.join(dir, `${card.id}.json`), next);
  fs.writeFileSync(path.join(dir, `${card.id}.md`), renderCardMarkdown(next));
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
    if (filter.status && !matchesStatusFilter(item.status, filter.status)) return false;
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

function matchesStatusFilter(actual, expected) {
  if (expected === "approved") return APPROVED_MEMORY_STATUSES.has(actual || "approved");
  return actual === expected;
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
    if (/^\s*#+\s+/.test(raw)) continue;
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
    .filter((match) => typeGate(match.type, text, match.score))
    .sort((a, b) => b.score - a.score || (TYPE_PRIORITY[b.type] || 0) - (TYPE_PRIORITY[a.type] || 0) || a.type.localeCompare(b.type));
}

function typeGate(type, text, score) {
  const lower = String(text || "").toLowerCase();
  const has = (pattern) => pattern.test(lower);
  if (type === "integration_blocker") {
    if (has(/\b(unblocked|resolved|approved|now supports|now works|fixed|mitigated|cleared|not blocked)\b/)) return false;
    return has(/\b(blocked|blocker|waiting|delay|needs?|requires?|cannot|can't|no api|access|credential|sandbox|whitelist|whitelisted|firewall approval|on-prem|eta)\b/);
  }
  if (type === "deployment_risk" && has(/\b(unblocked|resolved|approved|now supports|now works|fixed|mitigated|cleared|not blocked)\b/)) return false;
  if (type === "operator_workaround") {
    return has(/\b(workaround|manual|spreadsheet|personal lookup|override|shadow|hidden|calls warehouse|keeps?|edits?|operator checks?)\b/);
  }
  if (type === "sales_scoping_signal") {
    return has(/\b(sales assumed|before scoping|pre-sales|contract|deal|scope hardens|delivery discovered|ask sales)\b/);
  }
  if (type === "product_gap") {
    return has(/\b(product gap|gap candidate|missing feature|feature request|platform should|should support|first-class|core product|primitive)\b/);
  }
  if (type === "reusable_pattern") {
    return has(/\b(reusable pattern|reuse|reusable|before scoping|first slice|end-to-end|playbook|template|primitive)\b/);
  }
  if (type === "open_question") {
    return text.includes("?") || has(/\b(open question|unknown|needs answer|tbd|unclear|who owns|whether)\b/);
  }
  if (type === "stakeholder_fact") {
    return (
      has(/\b(sponsor|champion|operator|operators|it partner|approver|decision maker|owner|vendor)\b/) &&
      has(/\b(no owner|owner unknown|who owns|missing owner|unowned|not documented|undocumented|needs? .{0,40}owner|approver .*out|if .* out)\b/)
    );
  }
  if (type === "workflow_fact") {
    return (
      has(/\b(workflow|process|handoff|approval route|operator checks|exception|queue|triage|current process)\b/) &&
      has(/\b(hidden|manual|workaround|undocumented|not documented|missing|unknown|blocked|delay|side effect|operator reality|edge case)\b/)
    );
  }
  if (type === "customer_quirk") {
    return score >= 2 && has(/\b(customer-specific|policy|custom|only|large customers|priority freight|security review)\b/);
  }
  if (type === "decision") {
    return has(/\b(decided|decision|agreed|chose|will use|signed off|go with)\b/);
  }
  if (type === "mitigation") {
    return has(/\b(mitigation|fallback|workaround|unblocked|resolved|now supports|now works|fixed|mitigated|cleared|not blocked|plan b)\b/);
  }
  return true;
}

function candidateWorthWriting(candidate) {
  if (!candidate.claim || candidate.claim.length < 24) return false;
  if (!candidate.evidence || !candidate.evidence.length) return false;
  if (candidate.confidence <= 0.57) return false;
  if (!candidate.whyItMatters || !candidate.nextAction) return false;
  if (["stakeholder_fact", "workflow_fact"].includes(candidate.type) && !actionableContextClaim(candidate.claim)) return false;
  if (candidate.type === "integration_blocker" && !candidate.entities?.integrations?.length && !/\baccess|credential|sandbox|firewall|api|on-prem|blocked|waiting|delay\b/i.test(candidate.claim)) {
    return false;
  }
  return true;
}

function actionableContextClaim(claim) {
  return /\b(blocked|blocker|waiting|delay|missing|unknown|unclear|who owns|owner|unowned|not documented|undocumented|manual|workaround|approval route|side effect|scope|eval|ground truth|product gap|sales assumed)\b/i.test(
    claim || ""
  );
}

function attachConflicts(candidate, knownItems) {
  const conflicts = [];
  for (const item of knownItems || []) {
    const conflict = detectConflict(candidate, item);
    if (!conflict) continue;
    conflicts.push(conflict);
    candidate.edges.push({
      from: `candidate:${candidate.id}`,
      type: conflict.type,
      to: conflict.targetNode,
      metadata: conflict,
    });
    if (conflict.type !== "contradicts") {
      candidate.edges.push({
        from: `candidate:${candidate.id}`,
        type: "contradicts",
        to: conflict.targetNode,
        metadata: conflict,
      });
    }
  }
  return { ...candidate, conflicts };
}

function detectConflict(candidate, item) {
  if (!item || item.id === candidate.id) return null;
  if (item.type !== candidate.type && !relatedConflictTypes(candidate.type, item.type)) return null;
  if (!sameScope(candidate, item)) return null;
  if (claimSimilarity(candidate.claim, item.claim) < 0.24 && !sharedEntity(candidate, item)) return null;
  const left = claimPolarity(candidate.claim);
  const right = claimPolarity(item.claim);
  if (!left || !right || left === right) return null;
  const targetIsCard = Boolean(item.customers);
  const targetNode = targetIsCard ? `memory_card:${item.id}` : `candidate:${item.id}`;
  const newer = String(candidate.freshness || candidate.createdAt || "") > String(item.lastSeenAt || item.freshness || item.createdAt || "");
  return {
    type: newer && left === "resolved" ? "supersedes" : "contradicts",
    targetId: item.id,
    targetNode,
    targetClaim: item.claim,
    reason: `${left} evidence conflicts with ${right} evidence in same customer/deployment scope`,
    detectedAt: nowIso(),
  };
}

function relatedConflictTypes(left, right) {
  const groups = [
    new Set(["integration_blocker", "deployment_risk", "mitigation"]),
    new Set(["operator_workaround", "workflow_fact"]),
    new Set(["product_gap", "reusable_pattern"]),
    new Set(["decision", "open_question"]),
  ];
  return groups.some((group) => group.has(left) && group.has(right));
}

function sameScope(candidate, item) {
  const itemCustomers = item.customers || [item.customer].filter(Boolean);
  const itemDeployments = item.deployments || [item.deployment].filter(Boolean);
  const sameCustomer = !itemCustomers.length || itemCustomers.map(slugify).includes(slugify(candidate.customer));
  const sameDeployment =
    !candidate.deployment || !itemDeployments.length || itemDeployments.map(slugify).includes(slugify(candidate.deployment));
  return sameCustomer && sameDeployment;
}

function sharedEntity(candidate, item) {
  const left = entityScope(candidate);
  const right = entityScope(item);
  if (!left.length || !right.length) return false;
  return left.some((value) => right.includes(value));
}

function entityScope(item) {
  return [
    ...(item.entities?.systems || []),
    ...(item.entities?.integrations || []),
    ...(item.entities?.stakeholders || []),
    ...(item.appliesWhen || []),
  ]
    .map(slugify)
    .filter(Boolean);
}

function claimSimilarity(left, right) {
  const a = new Set(topTerms(left, 12));
  const b = new Set(topTerms(right, 12));
  if (!a.size || !b.size) return 0;
  let overlap = 0;
  for (const word of a) if (b.has(word)) overlap += 1;
  return overlap / Math.max(a.size, b.size);
}

function claimPolarity(text) {
  const lower = String(text || "").toLowerCase();
  if (/\b(no longer|unblocked|resolved|approved|now supports|now works|fixed|mitigated|cleared|not blocked)\b/.test(lower)) return "resolved";
  if (/\b(blocked|blocker|waiting|needs|requires|missing|cannot|can't|no api|risk|fragile|delay|firewall approval|credential)\b/.test(lower)) {
    return "blocked";
  }
  return null;
}

function inferRelationships(type, entities, claim) {
  const relationships = [];
  for (const system of entities.systems || []) relationships.push({ type: "applies_when", target: `System:${system}` });
  for (const integration of entities.integrations || []) relationships.push({ type: "applies_when", target: `Integration:${integration}` });
  if (type === "integration_blocker") relationships.push({ type: "blocks", target: "Deployment" });
  if (type === "mitigation") relationships.push({ type: "mitigated_by", target: truncate(claim, 80) });
  if (type === "product_gap") relationships.push({ type: "converted_to_product_gap", target: truncate(claim, 80) });
  return relationships;
}

function missingFieldsFor(type, entities, claim) {
  const missing = [];
  if (!entities.systems.length && ["integration_blocker", "deployment_risk", "product_gap"].includes(type)) missing.push("system");
  if (!entities.integrations.length && ["integration_blocker", "sales_scoping_signal"].includes(type)) missing.push("integration");
  if (!entities.stakeholders.length && ["stakeholder_fact", "operator_workaround", "decision"].includes(type)) missing.push("owner");
  if (type === "open_question" && !claim.includes("?")) missing.push("question_owner");
  return missing;
}

function assertCandidateEvidence(candidate, root) {
  if (!candidate.evidence || !candidate.evidence.length) throw new Error(`candidate ${candidate.id || "unknown"} needs evidence before approval`);
  const missing = validateEvidenceSources(candidate.evidence, root);
  if (missing.length) throw new Error(`candidate ${candidate.id || "unknown"} has missing source evidence: ${missing.join(", ")}`);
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
    freshness: source.timestamp || source.importedAt || nowIso(),
    relationships: inferRelationships(type, entities, clean),
    missingFields: missingFieldsFor(type, entities, clean),
    whyItMatters: whyCandidateMatters(type, clean),
    nextAction: candidateNextAction(type, clean, entities),
    conflicts: [],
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
    scopes: cardScopes(candidate),
    entities: candidate.entities || {},
    appliesWhen: candidate.appliesWhen || [],
    severity: candidate.severity || TYPE_DEFS[candidate.type]?.severity || "medium",
    owner: candidate.owner || candidate.suggestedOwner || TYPE_DEFS[candidate.type]?.owner || "FDE",
    confidence: candidate.confidence || 0.5,
    status: "approved",
    approvedBy: candidate.approvedBy || "local-fde",
    approvedAt: candidate.approvedAt || nowIso(),
    lastSeenAt: newestEvidenceDate(evidence) || candidate.createdAt || nowIso(),
    recurrenceCount: 1,
    fingerprint: candidate.fingerprint,
    conflicts: candidate.conflicts || [],
    reviewMetadata: candidate.reviewMetadata || {},
    edges: cardEdges(id, candidate),
  };
}

function reviewMetadataFor(candidate, updates = {}) {
  const role = updates.role || updates.reviewRole || candidate.reviewMetadata?.role || defaultReviewRole(candidate.type);
  return {
    ...(candidate.reviewMetadata || {}),
    role,
    reviewer: updates.approvedBy || updates.reviewedBy || candidate.approvedBy || candidate.reviewMetadata?.reviewer || "local-fde",
    reason: updates.reason || updates.reviewReason || candidate.reviewMetadata?.reason || "",
    scope: updates.scope || updates.reviewScope || candidate.reviewMetadata?.scope || "deployment",
    expiresAt: updates.expiresAt || updates.revalidationDate || updates.revalidateAfter || candidate.reviewMetadata?.expiresAt || null,
  };
}

function defaultReviewRole(type) {
  if (type === "product_gap") return "fde";
  if (type === "sales_scoping_signal") return "fde";
  return "fde";
}

function productDigestAllowed(card, options = {}) {
  if (options.includeUnreviewedProduct || options["include-unreviewed-product"]) return true;
  if (card.type !== "product_gap") return true;
  return ["product", "admin"].includes(card.reviewMetadata?.role);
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
    scopes: uniqueBy([...(existing.scopes || inferCardScopes(existing)), ...(next.scopes || inferCardScopes(next))], (scope) => `${slugify(scope.customer)}:${slugify(scope.deployment || "")}`),
    appliesWhen: unique([...(existing.appliesWhen || []), ...(next.appliesWhen || [])]),
    entities: {
      systems: unique([...(existing.entities?.systems || []), ...(next.entities?.systems || [])]),
      integrations: unique([...(existing.entities?.integrations || []), ...(next.entities?.integrations || [])]),
      stakeholders: unique([...(existing.entities?.stakeholders || []), ...(next.entities?.stakeholders || [])]),
    },
    conflicts: uniqueBy([...(existing.conflicts || []), ...(next.conflicts || [])], (conflict) => `${conflict.type}:${conflict.targetId}:${conflict.reason}`),
    approvedAt: existing.approvedAt || next.approvedAt,
    lastSeenAt: newest([existing.lastSeenAt, next.lastSeenAt, existing.approvedAt, next.approvedAt]),
    edges: uniqueBy([...(existing.edges || []), ...(next.edges || [])], (edge) => `${edge.from}:${edge.type}:${edge.to}`),
  };
}

function cardScopes(candidate) {
  return [
    {
      customer: slugify(candidate.customer || ""),
      deployment: candidate.deployment ? slugify(candidate.deployment) : null,
    },
  ].filter((scope) => scope.customer);
}

function inferCardScopes(card) {
  if (card.scopes?.length) return card.scopes;
  const evidenceScopes = (card.evidence || [])
    .map((item) => ({ customer: slugify(item.customer || ""), deployment: item.deployment ? slugify(item.deployment) : null }))
    .filter((scope) => scope.customer);
  if (evidenceScopes.length) return uniqueBy(evidenceScopes, (scope) => `${scope.customer}:${scope.deployment || ""}`);
  return (card.customers || []).map((customer) => ({ customer: slugify(customer), deployment: null })).filter((scope) => scope.customer);
}

function candidateEdges(candidateId, evidence, entities, type) {
  const edges = [
    { from: `evidence:${evidence.id}`, type: "evidence_for", to: `candidate:${candidateId}` },
    { from: `candidate:${candidateId}`, type: "extracted_from", to: `source_trace:${evidence.sourceTraceId}` },
  ];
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
  if (candidate.owner || candidate.suggestedOwner) edges.push({ from: `memory_card:${cardId}`, type: "owned_by", to: `owner:${slugify(candidate.owner || candidate.suggestedOwner)}` });
  for (const system of candidate.entities?.systems || []) edges.push({ from: `memory_card:${cardId}`, type: "applies_when", to: `system:${slugify(system)}` });
  for (const integration of candidate.entities?.integrations || []) {
    edges.push({ from: `memory_card:${cardId}`, type: "applies_when", to: `integration:${slugify(integration)}` });
  }
  if (candidate.type === "integration_blocker") edges.push({ from: `memory_card:${cardId}`, type: "blocks", to: `deployment:${slugify(candidate.deployment || candidate.customer)}` });
  if (candidate.type === "mitigation") edges.push({ from: `memory_card:${cardId}`, type: "mitigated_by", to: `owner:${slugify(candidate.owner || candidate.suggestedOwner || "fde")}` });
  for (const conflict of candidate.conflicts || []) {
    if (!conflict.targetId) continue;
    edges.push({
      from: `memory_card:${cardId}`,
      type: conflict.type || "contradicts",
      to: conflict.targetNode || `memory_card:${conflict.targetId}`,
      metadata: conflict,
    });
  }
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
    maturity: patternMaturity(cards, customers),
    firstSeenAt: oldest(cards.map((card) => card.approvedAt)),
    lastSeenAt: newest(cards.map((card) => card.lastSeenAt || card.approvedAt)),
    recommendedActions: recommendedActions(first.type, systems, integrations),
  };
}

function patternMaturity(cards, customers) {
  if (customers.length >= 2 || cards.length >= 3) return "confirmed_pattern";
  if (cards.length >= 2) return "pattern_candidate";
  return "local_lesson";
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
  if (!matchesExplicitScope(item, profile)) return 0;
  const terms = profileTerms(profile);
  if (!terms.length) return 1;
  const haystack = [
    item.claim,
    item.title,
    item.summary,
    item.type,
    item.customer,
    item.deployment,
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
  if (terms.length && score === 0) return 0;
  if (item.recurrenceCount) score += Math.min(4, item.recurrenceCount);
  if (item.severity === "high") score += 2;
  return score;
}

function matchesExplicitScope(item, profile = {}) {
  const customer = slugify(profile.customer || "");
  if (customer) {
    const customers = item.customers || [item.customer].filter(Boolean);
    if (customers.length && !customers.map(slugify).includes(customer)) return false;
  }
  const deployment = slugify(profile.deployment || "");
  if (deployment) {
    const deployments = item.deployments || [item.deployment].filter(Boolean);
    if (deployments.length && !deployments.map(slugify).includes(deployment)) return false;
  }
  return true;
}

function renderPreflight(profile, cards, candidates = [], sources = []) {
  const scorecard = preflightScorecard(cards, candidates, sources);
  const actionItems = preflightActionItems(cards, candidates);
  const lines = ["# Deployment Preflight", "", `Generated: ${nowIso()}`, "", "## Profile", ""];
  for (const [key, value] of Object.entries(profile)) {
    if (value && key !== "out") lines.push(`- ${humanize(key)}: ${value}`);
  }
  if (lines[lines.length - 1] !== "") lines.push("");
  lines.push("## Act Before Next Customer Meeting", "");
  if (!actionItems.length) {
    lines.push("No cited action claims yet. Import deployment traces, then run `fieldmemo review --for preflight` to approve durable lessons.");
  } else {
    for (const category of PREFLIGHT_CATEGORIES) {
      const items = actionItems.filter((item) => item.category === category.key);
      if (!items.length) continue;
      lines.push(`### ${category.title}`, "");
      for (const item of items) appendClaimDetails(lines, item);
    }
  }
  lines.push("");
  lines.push("## Readiness Scorecard", "");
  for (const section of scorecard) {
    lines.push(`### ${section.heading}`);
    lines.push("");
    lines.push(`- Status: ${section.status}`);
    lines.push(`- Confidence: ${section.confidence}`);
    lines.push(`- Next action: ${section.nextAction}`);
    if (section.evidence.length) {
      lines.push("- Evidence:");
      for (const item of section.evidence.slice(0, 3)) {
        lines.push(`  - ${item.claim} ${item.citation}${preflightEvidenceLabel(item)}${lifecycleEvidenceLabel(item)}`);
      }
    } else {
      lines.push("- Evidence: missing");
    }
    lines.push("");
  }
  appendFreshnessAndConflicts(lines, cards);
  lines.push("", "## Questions Before Kickoff", "");
  for (const question of preflightQuestions([...cards, ...candidates]).slice(0, 8)) lines.push(`- ${question}`);
  lines.push("", "## Claims To Review For This Preflight", "");
  const reviewItems = artifactCandidates("preflight", candidates, profile).slice(0, 8);
  if (!reviewItems.length) lines.push("- No artifact-relevant pending claims.");
  for (const candidate of reviewItems) lines.push(`- ${candidate.id}: ${candidate.claim} (${humanize(candidate.type)}, ${claimStatusLabel(candidate)}) ${cardCitation(candidate)}`);
  lines.push("", "## Routed Product And Sales Signals", "");
  const routed = [
    ...cards.map((card) => ({ ...card, source: "approved" })),
    ...candidates.map((candidate) => ({ ...candidate, source: "candidate" })),
  ]
    .filter((item) => ["product_gap", "sales_scoping_signal", "integration_blocker"].includes(item.type))
    .sort((a, b) => preflightItemWeight(b) - preflightItemWeight(a))
    .slice(0, 8);
  if (!routed.length) lines.push("- No routed signals yet.");
  for (const item of routed) lines.push(`- ${humanize(item.owner || item.suggestedOwner)}: ${item.claim} ${cardCitation(item)}${preflightEvidenceLabel(item)}`);
  lines.push("", "## Copy-Ready Customer Questions", "");
  for (const question of preflightQuestions([...cards, ...candidates]).slice(0, 6)) lines.push(`- ${question}`);
  appendCopyReadyHandoffBlocks(lines, [...cards, ...candidates], profile);
  return `${lines.join("\n").trim()}\n`;
}

const PREFLIGHT_CATEGORIES = [
  { key: "blockers", title: "Blockers" },
  { key: "missing_evidence", title: "Missing Evidence" },
  { key: "operator_reality", title: "Operator Reality" },
  { key: "sales_assumptions", title: "Sales Assumptions" },
  { key: "eval_gaps", title: "Eval Gaps" },
  { key: "product_gaps", title: "Product Gaps" },
];

function preflightActionItems(cards, candidates, limit = 8) {
  const items = [
    ...cards.map((card) => normalizePreflightItem(card, "approved")),
    ...candidates.map((candidate) => normalizePreflightItem(candidate, "candidate")),
  ]
    .filter((item) => item.category)
    .sort((a, b) => b.weight - a.weight || a.claim.localeCompare(b.claim));
  return ensureCategoryCoverage(dedupePreflightItems(items), limit);
}

function normalizePreflightItem(item, source) {
  const withSource = { ...item, source };
  const category = preflightCategory(item);
  return {
    ...withSource,
    category,
    weight: preflightItemWeight(withSource) + categoryWeight(category),
  };
}

function ensureCategoryCoverage(items, limit) {
  const selected = [];
  const selectedKeys = new Set();
  for (const category of PREFLIGHT_CATEGORIES) {
    const candidate = items.find((item) => item.category === category.key);
    if (!candidate) continue;
    selected.push(candidate);
    selectedKeys.add(slugify(candidate.claim || ""));
  }
  for (const item of items) {
    if (selected.length >= limit) break;
    const key = slugify(item.claim || "");
    if (!key || selectedKeys.has(key)) continue;
    selected.push(item);
    selectedKeys.add(key);
  }
  return dedupePreflightItems(selected)
    .sort((a, b) => categoryIndex(a.category) - categoryIndex(b.category) || b.weight - a.weight)
    .slice(0, limit);
}

function preflightCategory(item) {
  const claim = String(item.claim || "").toLowerCase();
  if (item.type === "sales_scoping_signal") return "sales_assumptions";
  if (item.type === "product_gap") return "product_gaps";
  if (item.type === "eval_criterion") return "eval_gaps";
  if (item.type === "operator_workaround" || /\b(operator reality|manual|spreadsheet|personal lookup|approval|warehouse|not documented|undocumented|workaround)\b/.test(claim)) {
    return "operator_reality";
  }
  if (item.type === "open_question" || (item.missingFields || []).length || /\b(unknown|unclear|who owns|nobody knows|needs?|missing|credential|sandbox|test environment)\b/.test(claim)) {
    return "missing_evidence";
  }
  if (["integration_blocker", "deployment_risk"].includes(item.type)) return "blockers";
  if (item.type === "mitigation") return "missing_evidence";
  return null;
}

function categoryWeight(category) {
  return {
    blockers: 8,
    missing_evidence: 7,
    operator_reality: 5,
    sales_assumptions: 5,
    eval_gaps: 4,
    product_gaps: 4,
  }[category] || 0;
}

function categoryIndex(category) {
  return PREFLIGHT_CATEGORIES.findIndex((item) => item.key === category);
}

function dedupePreflightItems(items) {
  return uniqueBy(items, (item) => slugify(item.claim || ""));
}

function appendClaimDetails(lines, item) {
  lines.push(`#### ${truncate(item.claim, 100)}`);
  lines.push(`- Claim: ${item.claim}`);
  lines.push(`- Type: ${humanize(item.type)} (${claimStatusLabel(item)})`);
  lines.push(`- Severity: ${item.severity || TYPE_DEFS[item.type]?.severity || "medium"}`);
  lines.push(`- Confidence: ${formatConfidence(item.confidence)}`);
  lines.push(`- Why it matters: ${item.whyItMatters || whyCandidateMatters(item.type, item.claim)}`);
  lines.push(`- Next action: ${item.nextAction || candidateNextAction(item.type, item.claim, item.entities || {})}`);
  lines.push(`- Owner: ${item.owner || item.suggestedOwner || TYPE_DEFS[item.type]?.owner || "FDE"}`);
  lines.push(`- Source: ${cardCitation(item) || "missing citation"}`);
  lines.push("");
}

function claimStatusLabel(item) {
  if (item.source === "candidate" || item.status === "candidate") return "candidate";
  if (!item.status) return item.source || "approved";
  return humanize(item.status);
}

function formatConfidence(value) {
  if (value == null) return "unknown";
  return Number(value).toFixed(2);
}

function preflightScorecard(cards, candidates = [], sources = []) {
  const items = [...cards.map((item) => ({ ...item, source: "approved" })), ...candidates.map((item) => ({ ...item, source: "candidate" }))];
  const defs = [
    {
      heading: "Outcome And Done Definition",
      types: ["eval_criterion"],
      keywordTypes: ["eval_criterion", "open_question"],
      keywords: ["outcome", "done", "success", "metric", "pilot", "acceptance"],
      missing: "Define the success metric and adoption threshold before scope hardens.",
    },
    {
      heading: "Stakeholders And Operators",
      types: ["stakeholder_fact", "operator_workaround"],
      keywordTypes: ["stakeholder_fact", "operator_workaround", "open_question"],
      keywords: ["sponsor", "champion", "operator", "it partner", "owner", "approver"],
      missing: "Identify the operator and the owner who can unblock access.",
    },
    {
      heading: "Systems Data And Access",
      types: ["integration_blocker"],
      keywordTypes: ["integration_blocker", "deployment_risk", "open_question"],
      keywords: ["api", "access", "credential", "sandbox", "firewall", "erp", "crm", "data"],
      missing: "Confirm system owner, credentials, sandbox, and data path.",
    },
    {
      heading: "Integration Risks",
      types: ["integration_blocker", "deployment_risk", "mitigation"],
      keywordTypes: ["integration_blocker", "deployment_risk", "mitigation", "open_question"],
      keywords: ["risk", "blocked", "unknown", "custom", "downstream", "legacy", "on-prem"],
      missing: "Pressure-test integration assumptions and downstream side effects.",
    },
    {
      heading: "First End-To-End Slice",
      types: ["reusable_pattern", "workflow_fact"],
      keywordTypes: ["reusable_pattern", "eval_criterion", "open_question"],
      keywords: ["first slice", "end-to-end", "real data", "pilot", "one order", "one invoice"],
      missing: "Pick one narrow workflow that can run on real data.",
    },
    {
      heading: "Eval Criteria And Feedback Loop",
      types: ["eval_criterion"],
      keywordTypes: ["eval_criterion", "open_question"],
      keywords: ["eval", "feedback", "ground truth", "correct", "error rate", "review"],
      missing: "Define correctness, ground truth, and operator feedback before real-data runs.",
    },
  ];
  return defs.map((def) => {
    const memoryEvidence = items
      .filter((item) => scorecardMemoryMatch(item, def))
      .sort((a, b) => preflightItemWeight(b) - preflightItemWeight(a))
      .map((item) => ({
        claim: item.claim,
        citation: cardCitation(item),
        source: item.source,
        severity: item.severity,
        type: item.type,
        status: item.status,
        lastSeenAt: item.lastSeenAt,
      }));
    const traceEvidence = sourceEvidenceFor(sources, def);
    const evidence = dedupePreflightEvidence([...memoryEvidence, ...traceEvidence]).slice(0, 4);
    const hasApproved = evidence.some((item) => item.source === "approved");
    const hasLifecycleWarning = evidence.some((item) => ["stale", "superseded"].includes(item.status));
    const hasBlocker = evidence.some((item) => /blocked|blocker|waiting|risk|unknown|missing|cannot|needs|requires/i.test(item.claim));
    const status = !evidence.length ? "Missing evidence" : hasLifecycleWarning ? "Risky" : hasBlocker ? "Blocked" : hasApproved ? "Ready enough" : "Risky";
    return {
      heading: def.heading,
      status,
      confidence: !evidence.length ? "low" : hasApproved ? "medium" : "low",
      nextAction: !evidence.length
        ? def.missing
        : hasLifecycleWarning
          ? "Revalidate stale or superseded evidence before relying on it."
          : hasBlocker
            ? "Resolve or owner-tag the risk before kickoff."
            : "Review candidate evidence and confirm with the operator or owner.",
      evidence,
    };
  });
}

function scorecardMemoryMatch(item, def) {
  if (def.types.includes(item.type)) return true;
  if (!(def.keywordTypes || []).includes(item.type)) return false;
  return keywordScore(item.claim, def.keywords) > 0;
}

function loadProfileSources(profile, root = process.cwd()) {
  return loadSources(profile?.customer || null, root).filter((source) => matchSourceProfile(source, profile));
}

function matchSourceProfile(source, profile = {}) {
  if (!profile) return true;
  if (profile.deployment && slugify(source.deployment || "") !== slugify(profile.deployment)) return false;
  const terms = [profile.segment, profile.integration, profile.system, profile.query].filter(Boolean).map((term) => slugify(term).replace(/-/g, " "));
  if (!terms.length) return true;
  const haystack = [source.customer, source.deployment, source.tool, source.title, source.body].join(" ").toLowerCase();
  return terms.some((term) => haystack.includes(term));
}

function sourceEvidenceFor(sources, def, limit = 3) {
  const matches = [];
  for (const source of sources || []) {
    for (const text of sourceSentences(source)) {
      const score = keywordScore(text, def.keywords);
      if (!score) continue;
      matches.push({
        claim: truncate(text, 180),
        citation: `[${source.id}${source.title ? ` ${source.title}` : ""}]`,
        source: "trace",
        severity: /blocked|blocker|waiting|risk|unknown|missing|cannot|needs|requires/i.test(text) ? "high" : "medium",
        score,
      });
    }
  }
  return matches.sort((a, b) => b.score - a.score || a.claim.localeCompare(b.claim)).slice(0, limit);
}

function dedupePreflightEvidence(evidence) {
  const seen = new Set();
  const out = [];
  for (const item of evidence) {
    const key = slugify(item.claim || "");
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function preflightEvidenceLabel(item) {
  if (item.source === "candidate") return " (candidate)";
  if (item.source === "trace") return " (trace)";
  return "";
}

function lifecycleEvidenceLabel(item) {
  if (!item.status || item.status === "approved") return "";
  if (["candidate", "local_only", "rejected"].includes(item.status)) return "";
  if (item.status === "pattern_candidate") return " (candidate pattern)";
  if (item.status === "confirmed_pattern") return " (confirmed pattern)";
  if (item.status === "stale") return " (needs revalidation)";
  if (item.status === "superseded") return " (superseded)";
  return ` (${humanize(item.status)})`;
}

function preflightItemWeight(item) {
  let score = 0;
  if (item.source === "approved") score += 3;
  if (item.status === "confirmed_pattern") score += 2;
  if (item.status === "pattern_candidate") score += 1;
  if (item.status === "stale") score -= 2;
  if (item.status === "superseded") score -= 4;
  if (item.severity === "high") score += 2;
  if (["integration_blocker", "deployment_risk"].includes(item.type)) score += 2;
  score += Number(item.confidence || 0);
  return score;
}

function preflightWatchItems(cards, candidates) {
  return [
    ...cards.map((card) => ({
      claim: card.claim,
      type: card.type,
      statusLabel: `${humanize(card.status || "approved")}, recurrence ${card.recurrenceCount || 1}`,
      citation: cardCitation(card),
      status: card.status,
      lastSeenAt: card.lastSeenAt,
      weight: preflightItemWeight({ ...card, source: "approved" }),
    })),
    ...candidates.map((candidate) => ({
      claim: candidate.claim,
      type: candidate.type,
      statusLabel: "candidate evidence",
      citation: cardCitation(candidate),
      status: candidate.status,
      weight: preflightItemWeight({ ...candidate, source: "candidate" }),
    })),
  ].sort((a, b) => b.weight - a.weight);
}

function renderChangesDigest(profile, candidates) {
  const lines = ["# Deployment Changes", "", `Generated: ${nowIso()}`, ""];
  const profileEntries = Object.entries(profile || {}).filter(([key, value]) => value && !["out", "noRecentChanges", "noDeltaSinceLastDigest", "all"].includes(key));
  if (profileEntries.length) {
    lines.push("## Profile", "");
    for (const [key, value] of profileEntries) lines.push(`- ${humanize(key)}: ${value}`);
    lines.push("");
  }
  if (profile.noRecentChanges) {
    lines.push("No meaningful changes since the last sync.");
    appendCopyReadyHandoffBlocks(lines, [], profile);
    return `${lines.join("\n").trim()}\n`;
  }
  if (profile.noDeltaSinceLastDigest) {
    lines.push("No meaningful changes since the last changes digest. Use `fieldmemo changes --all` to inspect all pending claims.");
    appendCopyReadyHandoffBlocks(lines, [], profile);
    return `${lines.join("\n").trim()}\n`;
  }
  if (!candidates.length) {
    lines.push("No meaningful changes found in pending deployment memory.");
    appendCopyReadyHandoffBlocks(lines, [], profile);
    return `${lines.join("\n").trim()}\n`;
  }
  const sections = [
    { title: "New Blockers", select: (candidate) => ["integration_blocker", "deployment_risk"].includes(candidate.type) && !resolvedClaim(candidate.claim) },
    { title: "Resolved Blockers", select: (candidate) => resolvedClaim(candidate.claim) },
    { title: "Decisions", select: (candidate) => candidate.type === "decision" },
    { title: "Open Questions", select: (candidate) => candidate.type === "open_question" },
    { title: "Product Gaps", select: (candidate) => candidate.type === "product_gap" },
    { title: "Mitigations", select: (candidate) => candidate.type === "mitigation" && !resolvedClaim(candidate.claim) },
  ];
  for (const section of sections) {
    const items = candidates.filter(section.select);
    lines.push(`## ${section.title}`, "");
    if (!items.length) {
      lines.push("- None found.");
    } else {
      for (const candidate of items.slice(0, 8)) {
        appendClaimDetails(lines, { ...candidate, source: "candidate" });
      }
    }
    lines.push("");
  }
  lines.push("## Claims Needing Review", "");
  for (const candidate of candidates.slice(0, 8)) {
    lines.push(`- ${candidate.id}: ${humanize(candidate.type)} - ${candidate.claim}`);
  }
  appendCopyReadyHandoffBlocks(lines, candidates, profile);
  return `${lines.join("\n").trim()}\n`;
}

function resolvedClaim(claim) {
  return /\b(no longer|unblocked|resolved|approved|now supports|now works|fixed|mitigated|cleared|not blocked)\b/i.test(claim || "");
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
      lines.push(`- Status: ${humanize(card.status || "approved")}`);
      lines.push(`- Customers: ${(card.customers || []).join(", ") || "unknown"}`);
      lines.push(`- Recurrence: ${card.recurrenceCount || 1}`);
      lines.push(`- Owner: ${card.owner || "FDE"}`);
      lines.push(`- Action: ${actionFn(card)}`);
      lines.push(`- Evidence: ${cardCitation(card) || "none"}`);
      if ((card.conflicts || []).length) lines.push(`- Conflicts: ${card.conflicts.map((item) => `${item.type} ${item.targetId}`).join(", ")}`);
      if (needsRevalidation(card)) lines.push(`- Freshness: needs revalidation; last seen ${card.lastSeenAt || card.approvedAt || "unknown"}`);
      lines.push("");
    }
  }
  appendFreshnessAndConflicts(lines, cards);
  appendCopyReadyHandoffBlocks(lines, cards, {});
  return `${lines.join("\n").trim()}\n`;
}

function appendFreshnessAndConflicts(lines, cards) {
  const warnings = (cards || []).filter((card) => ["stale", "superseded"].includes(card.status) || (card.conflicts || []).length || needsRevalidation(card));
  lines.push("", "## Freshness And Conflicts", "");
  if (!warnings.length) {
    lines.push("- No stale, superseded, or conflicting approved memory surfaced.");
    return;
  }
  for (const card of warnings.slice(0, 12)) {
    const parts = [];
    if (card.status) parts.push(`status ${humanize(card.status)}`);
    if (card.lastSeenAt || card.approvedAt) parts.push(`last seen ${card.lastSeenAt || card.approvedAt}`);
    if ((card.conflicts || []).length) parts.push(`conflicts ${card.conflicts.map((item) => `${item.type} ${item.targetId}`).join(", ")}`);
    lines.push(`- ${card.claim} - ${parts.join("; ")} ${cardCitation(card)}`);
  }
}

function appendCopyReadyHandoffBlocks(lines, items, profile = {}) {
  const scoped = (items || []).filter(Boolean);
  const risks = scoped.filter((item) => ["integration_blocker", "deployment_risk"].includes(item.type));
  const products = scoped.filter((item) => item.type === "product_gap");
  const sales = scoped.filter((item) => item.type === "sales_scoping_signal");
  const questions = preflightQuestions(scoped).slice(0, 4);
  const top = scoped.slice(0, 5);
  lines.push("", "## Copy-Ready Handoff Blocks", "");
  lines.push("### Slack Update", "");
  if (!top.length) {
    lines.push("- No cited deployment changes to share yet.");
  } else {
    lines.push(`- ${humanize(profile.customer || "deployment")} update: ${top.map((item) => `${truncate(item.claim, 90)} ${cardCitation(item)}`).join(" | ")}`);
  }
  lines.push("", "### Customer Questions", "");
  for (const question of questions.length ? questions : ["Who owns access, operator validation, and the first real-data slice?"]) lines.push(`- ${question}`);
  lines.push("", "### Linear/GitHub Product Issue", "");
  if (!products.length) {
    lines.push("- No product-gap draft yet.");
  } else {
    for (const item of products.slice(0, 3)) {
      lines.push(`- Title: ${truncate(item.claim, 80)}`);
      lines.push(`  Problem: ${item.claim}`);
      lines.push(`  Evidence: ${cardCitation(item) || "missing citation"}`);
      lines.push(`  Owner: ${item.owner || item.suggestedOwner || "Product"}`);
    }
  }
  lines.push("", "### Notion Kickoff Notes", "");
  if (!top.length) {
    lines.push("- No cited kickoff notes yet.");
  } else {
    for (const item of top.slice(0, 5)) lines.push(`- ${humanize(item.type)}: ${item.claim} ${cardCitation(item)}`);
  }
  lines.push("", "### Sales Scoping Questions", "");
  if (!sales.length) {
    lines.push("- Ask whether access, eval criteria, and workflow owner were validated before commitment.");
  } else {
    for (const item of sales.slice(0, 4)) lines.push(`- Did we validate this before scope hardened: ${truncate(item.claim, 120)} ${cardCitation(item)}`);
  }
  lines.push("", "### Internal Risk Summary", "");
  if (!risks.length) lines.push("- No cited blockers or deployment risks surfaced.");
  else for (const item of risks.slice(0, 5)) lines.push(`- ${humanize(item.type)}: ${item.claim} ${cardCitation(item)}${lifecycleEvidenceLabel(item)}`);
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
    lines.push(`- Why it matters: ${candidate.whyItMatters || whyCandidateMatters(candidate.type, candidate.claim)}`);
    lines.push(`- Next action: ${candidate.nextAction || candidateNextAction(candidate.type, candidate.claim, candidate.entities || {})}`);
    for (const evidence of candidate.evidence || []) lines.push(`- Evidence: ${evidence.quote} [${evidence.sourceTraceId}]`);
    lines.push("");
  }
  fs.writeFileSync(out, `${lines.join("\n").trim()}\n`);
  return out;
}

function artifactCandidates(scope, candidates, profile = {}) {
  const allowed = {
    preflight: new Set(["integration_blocker", "deployment_risk", "operator_workaround", "eval_criterion", "sales_scoping_signal", "product_gap", "open_question", "mitigation"]),
    "product-digest": new Set(["product_gap", "operator_workaround", "integration_blocker", "deployment_risk", "reusable_pattern"]),
    "sales-risks": new Set(["sales_scoping_signal", "integration_blocker", "deployment_risk", "eval_criterion", "open_question"]),
    changes: new Set(["integration_blocker", "deployment_risk", "decision", "open_question", "product_gap", "mitigation"]),
  };
  const selected = allowed[scope] === undefined ? null : allowed[scope];
  const filtered = (candidates || [])
    .filter((candidate) => candidate.status === "candidate")
    .filter((candidate) => !selected || selected.has(candidate.type))
    .filter((candidate) => scope !== "changes" || changeArtifactCandidate(candidate))
    .filter((candidate) => matchProfile(candidate, profile) > 0 || !hasProfileTerms(profile));
  if (scope === "preflight") return selectPreflightCandidates(filtered, artifactCandidateLimit(scope));
  return filtered
    .sort((a, b) => artifactCandidateWeight(b, scope) - artifactCandidateWeight(a, scope) || String(a.id).localeCompare(String(b.id)))
    .slice(0, artifactCandidateLimit(scope));
}

function selectPreflightCandidates(candidates, limit) {
  const ranked = (candidates || [])
    .map((candidate) => {
      const category = preflightCategory(candidate);
      return {
        ...candidate,
        category,
        weight: artifactCandidateWeight(candidate, "preflight") + categoryWeight(category),
      };
    })
    .filter((candidate) => candidate.category)
    .sort((a, b) => b.weight - a.weight || String(a.id).localeCompare(String(b.id)));
  return ensureCategoryCoverage(ranked, limit).map(({ category: _category, weight: _weight, ...candidate }) => candidate);
}

function artifactCandidateLimit(scope) {
  if (!scope) return Number.MAX_SAFE_INTEGER;
  if (scope === "changes") return 8;
  return 8;
}

function artifactCandidateWeight(candidate, scope) {
  let score = Number(candidate.confidence || 0);
  if (candidate.severity === "high") score += 2;
  if (scope === "preflight" && ["integration_blocker", "deployment_risk", "open_question"].includes(candidate.type)) score += 3;
  if (scope === "preflight" && ["operator_workaround", "sales_scoping_signal", "eval_criterion", "product_gap"].includes(candidate.type)) score += 2;
  if (scope === "product-digest" && candidate.type === "product_gap") score += 3;
  if (scope === "sales-risks" && candidate.type === "sales_scoping_signal") score += 3;
  if (scope === "changes" && ["decision", "open_question", "product_gap", "mitigation"].includes(candidate.type)) score += 3;
  if ((candidate.missingFields || []).length) score += 0.5;
  return score;
}

function changeArtifactCandidate(candidate) {
  if (["decision", "open_question", "product_gap", "mitigation"].includes(candidate.type)) return true;
  return /blocked|blocker|waiting|risk|unknown|missing|cannot|can't|delay|unblocked|resolved|approved|now supports|fixed|mitigated/i.test(candidate.claim || "");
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

function whyCandidateMatters(type, claim) {
  if (type === "integration_blocker") return "It can delay kickoff or first real-data slice unless the owner and access path are explicit.";
  if (type === "deployment_risk") return "It can invalidate scope, timeline, or delivery assumptions.";
  if (type === "operator_workaround") return "It captures operator reality that is often missing from sponsor summaries.";
  if (type === "product_gap") return "It may represent a product primitive that would prevent repeated field work.";
  if (type === "sales_scoping_signal") return "It should be verified before commitments harden.";
  if (type === "eval_criterion") return "It defines whether the deployment is actually working on real data.";
  if (type === "reusable_pattern") return "It may become repeatable guidance for similar deployments after recurrence is proven.";
  if (type === "open_question") return "It names missing evidence that should be closed before relying on the plan.";
  return `It adds deployment context for ${truncate(claim, 80)}.`;
}

function candidateNextAction(type, claim, entities = {}) {
  const systems = (entities.systems || []).join(" / ") || "the target system";
  if (type === "integration_blocker") return `Confirm owner, credentials, sandbox, and unblock date for ${systems}.`;
  if (type === "deployment_risk") return `Owner-tag the risk and decide whether it changes scope before kickoff.`;
  if (type === "operator_workaround") return `Shadow the operator and capture the workaround in eval or product evidence.`;
  if (type === "product_gap") return `Route to product with customer impact and recurrence evidence.`;
  if (type === "sales_scoping_signal") return `Add this as a sales discovery question before similar deals close.`;
  if (type === "eval_criterion") return `Turn this into an explicit eval or feedback-loop requirement.`;
  if (type === "reusable_pattern") return `Keep as a local lesson until another deployment proves recurrence.`;
  if (type === "open_question") return `Close this question with a named owner and source.`;
  return `Review before making this durable memory.`;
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

function needsRevalidation(card, now = Date.now()) {
  if (!card || card.status === "superseded") return false;
  if (!["high", "medium"].includes(card.severity)) return false;
  if (!["integration_blocker", "deployment_risk", "sales_scoping_signal"].includes(card.type)) return false;
  const seen = Date.parse(card.lastSeenAt || card.approvedAt || 0);
  if (!seen) return false;
  const ageDays = (now - seen) / (24 * 60 * 60 * 1000);
  return ageDays > HIGH_RISK_REVALIDATION_DAYS;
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
  artifactCandidates,
  extractMemoryCandidates,
  loadCandidates,
  loadCards,
  loadClusters,
  memoryStats,
  refreshClusters,
  rejectCandidate,
  markLocalOnlyCandidate,
  writeMemoryLessons,
  writeMemoryGaps,
  writeMemoryPatterns,
  writeChangesDigest,
  writePreflight,
  writeProductDigest,
  writeSalesRisks,
};
