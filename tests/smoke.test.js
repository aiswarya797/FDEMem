const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { main } = require("../lib/cli");
const { answerQuestion } = require("../lib/synthesis");
const { approveCandidate, artifactCandidates, loadCandidates, loadCards, markLocalOnlyCandidate } = require("../lib/memory");
const { hybridRetrieve } = require("../lib/retrieval");
const { startServer } = require("../lib/server");
const { addSource, loadSources } = require("../lib/store");
const { databasePath, upsertCard, validateEvidenceSources, withDatabase } = require("../lib/db");

async function run() {
  await testDatabaseEmptyDoesNotFallbackToJson();
  await testLegacyMemoryMigration();
  await testGraphTraversalConflictExpansion();
  await testPreflightFirstAdoptionContracts();
  await testGoldenFdePreflightHarness();
  await testLifecycleWorkflowFitAndNotebook();
  await testEnterpriseReadinessAndRetrievalIntelligence();
  await testCliSmokeAndIncrementalFolderSync();
}

async function withTmp(fn) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fieldmemo-"));
  const old = process.cwd();
  try {
    process.chdir(tmp);
    await fn(tmp);
  } finally {
    process.chdir(old);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function once(emitter, event) {
  if (event === "listening" && emitter.listening) return Promise.resolve();
  return new Promise((resolve) => emitter.once(event, resolve));
}

function closeServer(server) {
  return new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
}

async function testDatabaseEmptyDoesNotFallbackToJson() {
  await withTmp(async () => {
    await main(["init"]);
    fs.writeFileSync(
      "memory/cards/Mstale.json",
      JSON.stringify(
        {
          id: "Mstale",
          type: "integration_blocker",
          claim: "stale JSON card must not load",
          status: "approved",
          customers: ["stale-co"],
          evidence: [{ id: "Estale", sourceTraceId: "Smissing", quote: "missing" }],
        },
        null,
        2
      )
    );
    assert.equal(loadCards({ customer: "stale-co" }).length, 0, "SQLite-ready empty result must not fall back to stale JSON");
  });
}

async function testLegacyMemoryMigration() {
  await withTmp(async (tmp) => {
    fs.mkdirSync("sources/legacy-co", { recursive: true });
    fs.mkdirSync("memory/cards", { recursive: true });
    fs.writeFileSync(
      "sources/legacy-co/legacy.md",
      [
        "---",
        JSON.stringify({
          id: "Slegacy",
          customer: "legacy-co",
          tool: "local",
          title: "legacy.md",
          url: "legacy.md",
          importedAt: "2026-01-01T00:00:00.000Z",
        }),
        "---",
        "",
        "Legacy ERP firewall approval blocked kickoff.",
      ].join("\n")
    );
    fs.writeFileSync(
      "memory/cards/Mlegacy.json",
      JSON.stringify(legacyCard("Mlegacy", "Slegacy", "Legacy ERP firewall approval blocked kickoff."), null, 2)
    );
    fs.writeFileSync(
      "memory/cards/Mbroken.json",
      JSON.stringify(legacyCard("Mbroken", "Smissing", "Broken memory should not migrate."), null, 2)
    );

    await main(["init"]);
    const cards = loadCards({ customer: "legacy-co" });
    assert(cards.some((card) => card.id === "Mlegacy"), "valid legacy card must migrate into SQLite");
    assert(!cards.some((card) => card.id === "Mbroken"), "legacy card with missing evidence source must be skipped");
    const dbState = withDatabase(tmp, (db) => ({
      fts: db.prepare("SELECT COUNT(*) AS count FROM memory_fts WHERE card_id = 'Mlegacy'").get().count,
      skipped: db
        .prepare("SELECT COUNT(*) AS count FROM audit_log WHERE action = 'legacy_memory.skipped' AND entity_id = 'Mbroken'")
        .get().count,
    }));
    assert.equal(dbState.fts, 1, "migrated legacy card must be searchable through memory_fts");
    assert.equal(dbState.skipped, 1, "skipped broken legacy card must be audited");
  });
}

function legacyCard(id, sourceTraceId, claim) {
  return {
    id,
    type: "integration_blocker",
    claim,
    status: "approved",
    owner: "FDE",
    severity: "high",
    confidence: 0.8,
    customers: ["legacy-co"],
    deployments: [],
    entities: { systems: ["erp"], integrations: ["firewall"], stakeholders: [] },
    appliesWhen: ["erp", "firewall"],
    evidence: [
      {
        id: `E${id}`,
        sourceTraceId,
        quote: claim,
        customer: "legacy-co",
        sourceUrl: "legacy.md",
        tool: "local",
        title: "legacy.md",
      },
    ],
    evidenceIds: [`E${id}`],
    conflicts: [],
    recurrenceCount: 2,
    approvedBy: "legacy",
    approvedAt: "2026-01-02T00:00:00.000Z",
    lastSeenAt: "2026-01-02T00:00:00.000Z",
    version: 3,
  };
}

async function testGraphTraversalConflictExpansion() {
  await withTmp(async () => {
    await main(["init"]);
    const source = addSource({
      customer: "graph-co",
      tool: "local",
      title: "graph-note",
      url: "graph-note.md",
      text: "Firewall blocker delays ERP. Sandbox credentials are now approved.",
    });
    const evidence = {
      id: "Egraph",
      sourceTraceId: source.sourceId,
      quote: "Firewall blocker delays ERP.",
      customer: "graph-co",
      tool: "local",
      title: "graph-note",
    };
    upsertCard(cardForGraph("MgraphA", "Firewall blocker delays ERP rollout.", evidence));
    upsertCard(cardForGraph("MgraphB", "Sandbox credentials are now approved.", { ...evidence, id: "EgraphB", quote: "Sandbox credentials are now approved." }));
    withDatabase(process.cwd(), (db) => {
      db.prepare(
        "INSERT OR IGNORE INTO graph_edges (id, from_node, edge_type, to_node, card_id, metadata_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
      ).run(
        "GgraphConflict",
        "memory_card:MgraphA",
        "contradicts",
        "memory_card:MgraphB",
        "MgraphA",
        JSON.stringify({ reason: "manual test conflict" }),
        "2026-01-03T00:00:00.000Z"
      );
    });
    const retrieval = hybridRetrieve("graph-co", "firewall blocker", { provider: "none" });
    assert(retrieval.graphExpandedCards.some((card) => card.id === "MgraphB"), "graph traversal must pull conflict target card");
    assert(retrieval.conflicts.some((conflict) => conflict.targetId === "MgraphB"), "graph conflict edge must surface in retrieval conflicts");
  });
}

async function testPreflightFirstAdoptionContracts() {
  await withTmp(async () => {
    fs.mkdirSync("exports/acme", { recursive: true });
    fs.mkdirSync("exports/beta", { recursive: true });
    fs.writeFileSync(
      "exports/acme/kickoff.md",
      [
        "# Acme kickoff notes",
        "Outcome: reduce invoice exceptions from two days to one hour.",
        "Sponsor: CFO. Champion: AP manager. Operator: Lina on invoice desk. IT partner manages ERP and firewall changes.",
        "Workflow: operator checks invoice, vendor, PO, approval route, and GL code.",
        "Hidden workaround: Lina keeps approval overrides in a spreadsheet.",
        "Risk: ERP is on-prem and API access needs firewall approval.",
        "First slice: one invoice type end-to-end on real data with human review.",
        "Eval: correct vendor, PO, GL code, and rejection reason.",
        "Guardrail: assistant must not create the order directly until two consecutive days stay above 95 percent operator acceptance.",
        "Product gap: platform should capture operator correction reasons as eval cases.",
        "Decision: agreed to use CSV export for phase one.",
      ].join("\n")
    );
    fs.writeFileSync("exports/beta/risk.md", "Risk: CRM API access is blocked by the Beta security review for an Acme-style invoice rollout.");

    await main(["init"]);
    await main(["onboard", "Acme Finance", "--path", "exports/acme", "--tags", "erp,invoice", "--no-review"]);
    await main(["import", "exports/beta", "--customer", "Beta Health"]);
    await main(["extract", "--customer", "Beta Health"]);

    const acmePending = loadCandidates({ customer: "acme-finance", status: "candidate" });
    assert(acmePending.length > 0, "onboard should create pending candidates before approval");
    assert(
      acmePending.every((candidate) => candidate.evidence?.length && candidate.whyItMatters && candidate.nextAction),
      "durable-review candidates must carry evidence, why-it-matters, and next action"
    );
    assert(
      !acmePending.some((candidate) => candidate.type === "integration_blocker" && candidate.claim.includes("IT partner manages ERP and firewall changes")),
      "stakeholder ownership sentence must not become an integration blocker"
    );
    assert(
      !acmePending.some((candidate) => candidate.type === "operator_workaround" && candidate.claim.startsWith("assistant must not create")),
      "eval guardrail must not become an operator workaround without actual workaround behavior"
    );

    await main(["preflight", "Acme Finance"]);
    const preflight = fs.readFileSync("memory/preflight/acme-finance-preflight.md", "utf8");
    assert(preflight.includes("Readiness Scorecard"), "preflight must lead with a readiness scorecard");
    assert(preflight.includes("Outcome And Done Definition"));
    assert(preflight.includes("Stakeholders And Operators"));
    assert(preflight.includes("Systems Data And Access"));
    assert(preflight.includes("Integration Risks"));
    assert(preflight.includes("First End-To-End Slice"));
    assert(preflight.includes("Eval Criteria And Feedback Loop"));
    assert(preflight.includes("Status:"));
    assert(preflight.includes("Confidence:"));
    assert(preflight.includes("Next action:"));
    assert(preflight.includes("(candidate)"), "preflight should use candidate evidence before durable approval");
    assert(!preflight.includes("Beta security review"), "positional preflight customer must scope evidence to that customer");

    const preflightCandidates = artifactCandidates("preflight", acmePending, { customer: "Acme Finance" });
    assert(preflightCandidates.length > 0, "preflight review scope must select relevant candidates");
    assert(preflightCandidates.length < acmePending.length, "artifact-gated review must be smaller than the full pending queue");
    const changesCandidates = artifactCandidates("changes", acmePending, { customer: "Acme Finance" });
    assert(changesCandidates.length > 0, "changes review scope must select relevant candidates");
    assert(changesCandidates.length < acmePending.length, "changes review scope must be smaller than the full pending queue");
    assert(
      !artifactCandidates("changes", loadCandidates({ status: "candidate" }), { customer: "Acme Finance" }).some((candidate) =>
        candidate.claim.includes("Beta security review")
      ),
      "changes review scope must not leak another customer even if their claim mentions the requested customer"
    );
    await main(["changes", "Acme Finance"]);
    const changes = fs.readFileSync("memory/changes/acme-finance-changes.md", "utf8");
    assert(changes.includes("Deployment Changes"), "changes command must write a deployment changes artifact");
    assert(!changes.includes("Beta security review"), "changes artifact must scope evidence to the requested customer");

    markLocalOnlyCandidate(preflightCandidates[0], { reviewedBy: "test" });
    assert.equal(loadCandidates({ customer: "acme-finance", status: "local_only" }).length, 1, "local-only review state must persist");
    assert.equal(loadCards({ customer: "acme-finance" }).length, 0, "local-only candidates must not create approved cards");

    const approvable = artifactCandidates("preflight", loadCandidates({ customer: "acme-finance", status: "candidate" }), { customer: "Acme Finance" })[0];
    approveCandidate(approvable, { approvedBy: "test" });
    await main(["lessons", "Acme Finance"]);
    await main(["patterns", "Acme Finance"]);
    const lessons = fs.readFileSync("memory/lessons/index.md", "utf8");
    const patterns = fs.readFileSync("memory/patterns/index.md", "utf8");
    assert(lessons.includes("Local Deployment Lessons"), "single-deployment approved memory should render as a lesson");
    assert(!patterns.includes("Recurrence: 1"), "patterns must exclude recurrence-1 memories by default");
  });
}

async function testGoldenFdePreflightHarness() {
  await withTmp(async () => {
    const fixture = path.join(__dirname, "fixtures", "golden", "northstar");
    fs.mkdirSync("exports", { recursive: true });
    fs.cpSync(fixture, "exports/northstar", { recursive: true });

    await main(["init"]);
    await main(["onboard", "Northstar Logistics", "--path", "exports/northstar", "--tags", "logistics,erp", "--no-review"]);

    const pending = loadCandidates({ customer: "northstar-logistics", status: "candidate" });
    assert(pending.length >= 8, "golden fixture should produce enough actionable candidates for preflight ranking");
    assert(
      pending.every((candidate) => !["stakeholder_fact", "workflow_fact"].includes(candidate.type)),
      "ordinary stakeholder/workflow facts should not become durable memory candidates"
    );
    assert(
      !pending.some((candidate) => /Sponsor: VP Operations|Workflow: order email arrives/.test(candidate.claim)),
      "ordinary kickoff facts must not be promoted into the review queue"
    );
    const precision = pending.filter((candidate) => candidate.evidence?.length && candidate.whyItMatters && candidate.nextAction && candidate.confidence >= 0.58).length / pending.length;
    assert(precision >= 0.9, `golden extraction precision too low: ${precision}`);
    for (const candidate of pending) {
      assert.deepEqual(validateEvidenceSources(candidate.evidence), [], `candidate ${candidate.id} citation must remain valid`);
    }

    await main(["preflight", "Northstar Logistics"]);
    const preflight = fs.readFileSync("memory/preflight/northstar-logistics-preflight.md", "utf8");
    const actionStart = preflight.indexOf("## Act Before Next Customer Meeting");
    const scorecardStart = preflight.indexOf("## Readiness Scorecard");
    const actionBlock = preflight.slice(actionStart, scorecardStart);
    assert(actionStart !== -1 && scorecardStart > actionStart, "preflight must lead with the action block before the scorecard");
    for (const heading of ["### Blockers", "### Missing Evidence", "### Operator Reality", "### Sales Assumptions", "### Eval Gaps", "### Product Gaps"]) {
      assert(actionBlock.includes(heading), `preflight action block must include ${heading}`);
    }
    for (const field of ["- Claim:", "- Type:", "- Severity:", "- Confidence:", "- Why it matters:", "- Next action:", "- Owner:", "- Source:"]) {
      assert(actionBlock.includes(field), `top preflight claims must include ${field}`);
    }
    assert(actionBlock.includes("Business Central is on-premise"), "top preflight blockers should include the on-prem/firewall risk");
    assert(actionBlock.includes("sales assumed cloud Business Central"), "top preflight risks should include the sales assumption");
    assert(actionBlock.includes("custom trigger fires"), "top preflight risks should include unknown downstream side effects");
    assert(!actionBlock.includes("Sponsor: VP Operations"), "top preflight must not promote ordinary stakeholder facts");

    await main(["changes", "Northstar Logistics"]);
    const firstChanges = fs.readFileSync("memory/changes/northstar-logistics-changes.md", "utf8");
    assert(firstChanges.includes("New Blockers"), "changes should include new blockers");
    assert(firstChanges.includes("Resolved Blockers"), "changes should include resolved blockers");
    assert(firstChanges.includes("unblocked after IT approved"), "changes should include resolved blocker evidence");
    await main(["changes", "Northstar Logistics"]);
    const repeatedChanges = fs.readFileSync("memory/changes/northstar-logistics-changes.md", "utf8");
    assert(repeatedChanges.includes("No meaningful changes since the last changes digest"), "changes should not repeat previously shown deltas");

    const productGap = loadCandidates({ customer: "northstar-logistics", status: "candidate" }).find((candidate) => candidate.type === "product_gap");
    approveCandidate(productGap, { approvedBy: "fde", role: "fde", reason: "local deployment lesson", scope: "preflight" });
    await main(["product-digest"]);
    const productDigest = fs.readFileSync("memory/product-digest.md", "utf8");
    assert(!productDigest.includes("operator correction reasons"), "FDE-approved product gap should not enter product digest without product/admin approval");
  });
}

async function testLifecycleWorkflowFitAndNotebook() {
  await withTmp(async () => {
    await main(["init"]);

    addSource({
      customer: "Acme Finance",
      tool: "local",
      title: "old-blocker",
      timestamp: "2025-01-01T00:00:00.000Z",
      text: "Risk: ERP API access is blocked waiting for firewall approval.",
    });
    await main(["extract", "--customer", "Acme Finance"]);
    let blocker = loadCandidates({ customer: "acme-finance", status: "candidate" }).find((candidate) => candidate.type === "integration_blocker" || candidate.type === "deployment_risk");
    assert(blocker, "old blocker candidate should be extracted");
    approveCandidate(blocker, { approvedBy: "lifecycle-test" });
    assert(
      loadCards({ customer: "acme-finance", status: "approved" }).some((card) => card.status === "stale"),
      "old high-risk approved memory should be marked stale for revalidation"
    );

    addSource({
      customer: "Acme Finance",
      tool: "local",
      title: "resolved-blocker",
      timestamp: "2026-06-01T00:00:00.000Z",
      text: "Mitigation: ERP API access is unblocked after firewall approval.",
    });
    await main(["extract", "--customer", "Acme Finance"]);
    const mitigation = loadCandidates({ customer: "acme-finance", status: "candidate" }).find((candidate) => candidate.type === "mitigation");
    assert(mitigation, "resolved blocker should extract as mitigation");
    approveCandidate(mitigation, { approvedBy: "lifecycle-test" });
    assert(
      loadCards({ customer: "acme-finance", status: "approved" }).some((card) => card.status === "superseded"),
      "new resolved evidence should mark older blocked memory superseded"
    );

    addSource({
      customer: "Acme Finance",
      tool: "local",
      title: "acme-product-gap",
      text: "Product gap: platform should capture operator correction reasons as eval cases.",
    });
    addSource({
      customer: "Beta Health",
      tool: "local",
      title: "beta-product-gap",
      text: "Product gap: platform should capture operator correction reasons as eval cases.",
    });
    await main(["extract", "--customer", "Acme Finance"]);
    await main(["extract", "--customer", "Beta Health"]);
    for (const candidate of loadCandidates({ status: "candidate" }).filter((item) => item.type === "product_gap")) {
      approveCandidate(candidate, { approvedBy: "pattern-test" });
    }
    assert(
      loadCards({ status: "approved", type: "product_gap" }).some((card) => card.status === "confirmed_pattern"),
      "repeated cross-customer memory should mature to confirmed_pattern"
    );

    await main(["preflight", "Acme Finance"]);
    await main(["changes", "Acme Finance", "--all"]);
    await main(["product-digest"]);
    await main(["brief", "Acme Finance"]);
    const preflight = fs.readFileSync("memory/preflight/acme-finance-preflight.md", "utf8");
    const changes = fs.readFileSync("memory/changes/acme-finance-changes.md", "utf8");
    const productDigest = fs.readFileSync("memory/product-digest.md", "utf8");
    const brief = fs.readFileSync("briefs/acme-finance.md", "utf8");
    assert(preflight.includes("Freshness And Conflicts"), "preflight must surface lifecycle warnings");
    assert(preflight.includes("Copy-Ready Handoff Blocks"), "preflight must include handoff copy");
    assert(changes.includes("Copy-Ready Handoff Blocks"), "changes artifact must include handoff copy");
    assert(productDigest.includes("Copy-Ready Handoff Blocks"), "product digest must include handoff copy");
    assert(brief.includes("Copy-Ready Handoff Blocks"), "brief must include handoff copy");

    const answer = await answerQuestion("acme-finance", loadSources("acme-finance"), "Is ERP API access still blocked?", { provider: "none" });
    assert(answer.includes("superseded") || answer.includes("lifecycle review"), "retrieval freshness must mention stale or superseded lifecycle state");

    const server = startServer({ customer: "acme-finance", sources: loadSources("acme-finance"), port: 0, provider: "none" });
    try {
      await once(server, "listening");
      const port = server.address().port;
      const html = await (await fetch(`http://localhost:${port}/`)).text();
      assert(html.includes("deployment notebook"), "browser UI should open as a deployment notebook");
      assert(html.includes("Candidate Claims"), "browser UI should show artifact-relevant candidate claims");
      assert(html.includes("Approve"), "browser UI should expose review controls");
      assert(html.includes("Chat"), "browser UI should keep chat secondary");
    } finally {
      await closeServer(server);
    }
  });
}

async function testEnterpriseReadinessAndRetrievalIntelligence() {
  await withTmp(async (tmp) => {
    fs.mkdirSync("exports/acme", { recursive: true });
    fs.writeFileSync(
      "exports/acme/private.md",
      [
        "Sponsor email: sam@example.com. Phone: 415-555-1212.",
        "api_key=sk_live_secret",
        "Risk: SSO access is blocked waiting for Okta approval.",
        "Product gap: platform should capture operator correction reasons as eval cases.",
        "Sales assumed OAuth support before scoping.",
      ].join("\n")
    );
    await main(["init"]);
    await main(["import", "exports/acme", "--customer", "Acme Finance", "--permissions-scope", "customer"]);
    const source = loadSources("acme-finance")[0];
    assert(source.body.includes("[redacted-email]"), "source persistence should redact emails");
    assert(source.body.includes("[redacted-phone]"), "source persistence should redact phone numbers");
    assert(source.body.includes("[redacted-secret]"), "source persistence should redact secrets");
    assert.equal(source.permissionsScope, "customer", "source should track permissions scope");
    await main(["extract", "--customer", "Acme Finance"]);

    const productGap = loadCandidates({ customer: "acme-finance", status: "candidate" }).find((candidate) => candidate.type === "product_gap");
    assert(productGap, "product gap should extract");
    const blocker = loadCandidates({ customer: "acme-finance", status: "candidate" }).find((candidate) => candidate.type === "integration_blocker");
    const sales = loadCandidates({ customer: "acme-finance", status: "candidate" }).find((candidate) => candidate.type === "sales_scoping_signal");
    assert(blocker, "integration blocker should extract");
    assert(sales, "sales scoping signal should extract");
    approveCandidate(blocker, { approvedBy: "fde", role: "fde", reason: "risk review", scope: "preflight" });
    approveCandidate(sales, { approvedBy: "sales", role: "sales", reason: "scoping review", scope: "sales-risks" });
    approveCandidate(productGap, { approvedBy: "fde", role: "fde", reason: "local lesson", scope: "deployment" });
    await main(["product-digest"]);
    let productDigest = fs.readFileSync("memory/product-digest.md", "utf8");
    assert(!productDigest.includes("operator correction reasons"), "FDE-approved product gap should not enter product digest by default");

    addSource({
      customer: "Acme Finance",
      tool: "local",
      title: "product-review",
      text: "Product gap: platform should capture pricing override reasons as eval cases.",
    });
    await main(["extract", "--customer", "Acme Finance"]);
    const productReviewed = loadCandidates({ customer: "acme-finance", status: "candidate" }).find((candidate) => candidate.type === "product_gap");
    approveCandidate(productReviewed, { approvedBy: "pm", role: "product", reason: "roadmap triage", scope: "product-digest" });
    await main(["product-digest"]);
    productDigest = fs.readFileSync("memory/product-digest.md", "utf8");
    assert(productDigest.includes("pricing override reasons"), "product-approved gap should enter product digest");

    addSource({
      customer: "Beta Health",
      tool: "local",
      title: "same-pattern",
      text: "Product gap: platform should capture pricing override reasons as eval cases.",
    });
    await main(["extract", "--customer", "Beta Health"]);
    const betaGap = loadCandidates({ customer: "beta-health", status: "candidate" }).find((candidate) => candidate.type === "product_gap");
    approveCandidate(betaGap, { approvedBy: "pm", role: "product", reason: "recurs", scope: "product-digest" });
    await main(["patterns"]);
    const patterns = fs.readFileSync("memory/patterns/index.md", "utf8");
    assert(patterns.includes("2 customers (names hidden)"), "cross-customer pattern output should anonymize customer names by default");
    assert(!patterns.includes("Acme Finance") && !patterns.includes("Beta Health"), "cross-customer pattern output should not show customer names by default");

    addSource({
      customer: "Acme Finance",
      deployment: "alpha",
      tool: "local",
      title: "alpha-blocker",
      text: "Risk: shared SSO access is blocked waiting for security approval.",
    });
    addSource({
      customer: "Beta Health",
      deployment: "beta",
      tool: "local",
      title: "beta-blocker",
      text: "Risk: shared SSO access is blocked waiting for security approval.",
    });
    await main(["extract", "--customer", "Acme Finance"]);
    await main(["extract", "--customer", "Beta Health"]);
    for (const candidate of loadCandidates({ status: "candidate" }).filter((item) => item.claim.includes("shared SSO access"))) {
      approveCandidate(candidate, { approvedBy: "fde", role: "fde", reason: "scope regression", scope: "preflight" });
    }
    const impossible = hybridRetrieve("Acme Finance", "shared SSO access", { provider: "none", deployment: "beta", mode: "preflight" });
    assert.equal(impossible.cards.length, 0, "merged cards must not create impossible customer/deployment pairs");
    assert.equal(impossible.graphExpandedCards.length, 0, "graph expansion must not create impossible customer/deployment pairs");

    addSource({
      customer: "Acme Finance",
      tool: "local",
      title: "named-pattern-acme",
      text: "Product gap: Acme Finance platform should support Okta approval override reasons.",
    });
    addSource({
      customer: "Beta Health",
      tool: "local",
      title: "named-pattern-beta",
      text: "Product gap: Acme Finance platform should support Okta approval override reasons.",
    });
    await main(["extract", "--customer", "Acme Finance"]);
    await main(["extract", "--customer", "Beta Health"]);
    for (const candidate of loadCandidates({ status: "candidate" }).filter((item) => item.claim.includes("Acme Finance platform"))) {
      approveCandidate(candidate, { approvedBy: "pm", role: "product", reason: "anonymize regression", scope: "product-digest" });
    }
    await main(["patterns"]);
    const anonymizedPatterns = fs.readFileSync("memory/patterns/index.md", "utf8");
    assert(!anonymizedPatterns.includes("Acme Finance platform"), "pattern summary must anonymize customer names inside claims");
    assert(!/Acme[:\-\s]?Finance/i.test(anonymizedPatterns), "pattern output must anonymize tokenized customer-name variants");
    assert(!/Beta[:\-\s]?Health/i.test(anonymizedPatterns), "pattern output must anonymize all customer-name variants");

    const denied = hybridRetrieve(null, "Okta access blocked", { provider: "none" });
    assert(denied.missingInformation.some((item) => item.includes("Cross-customer retrieval is disabled")), "retrieval must deny cross-customer search by default");
    const semantic = hybridRetrieve("Acme Finance", "auth credentials blocked", { provider: "none", mode: "preflight" });
    assert(semantic.cards.some((card) => /sso|okta|access/i.test(card.claim)), "local semantic retrieval should find auth/access memory with different wording");

    const productMode = hybridRetrieve("Acme Finance", "what should product know about access and correction", { provider: "none", mode: "product-digest" });
    assert.equal(productMode.cards[0]?.type, "product_gap", "product digest mode should favor product gaps");
    const salesMode = hybridRetrieve("Acme Finance", "what should sales validate", { provider: "none", mode: "sales-risks" });
    assert.equal(salesMode.cards[0]?.type, "sales_scoping_signal", "sales mode should favor sales scoping signals first");
    const preflightMode = hybridRetrieve("Acme Finance", "manual owner evidence", {
      provider: "none",
      mode: "preflight",
      keywordSearch: () => ({
        cards: [
          { id: "manual-complete", type: "integration_blocker", claim: "Manual complete blocker", status: "approved", severity: "high", customers: ["acme-finance"], evidence: [{ sourceTraceId: "Smanual", quote: "Manual complete blocker" }], missingFields: [] },
          { id: "manual-missing", type: "integration_blocker", claim: "Manual missing owner blocker", status: "approved", severity: "high", customers: ["acme-finance"], evidence: [{ sourceTraceId: "Smanual", quote: "Manual missing owner blocker" }], missingFields: ["owner"] },
        ],
        chunks: [],
      }),
      vectorSearch: () => ({ cards: [], chunks: [] }),
      graphExpand: () => ({ cards: [], edges: [], nodes: [] }),
    });
    assert.equal(preflightMode.cards[0]?.id, "manual-missing", "preflight mode should promote missing owner/evidence gaps");

    await main(["export", "--out", "fm-export"]);
    assert(fs.existsSync("fm-export/manifest.json"), "export should write a portable manifest");
    await main(["backup", "verify"]);
    assert.notEqual(process.exitCode, 1, "backup verify should pass before corruption");
    const card = loadCards({ customer: "acme-finance" })[0];
    withDatabase(tmp, (db) => db.prepare("UPDATE memory_cards SET evidence_json = ? WHERE id = ?").run(JSON.stringify([{ id: "Ebroken", sourceTraceId: card.evidence[0].sourceTraceId, quote: "this quote does not exist in the source" }]), card.id));
    await main(["backup", "verify"]);
    assert.equal(process.exitCode, 1, "backup verify should detect broken card evidence quotes");
    process.exitCode = 0;

    const auditRows = withDatabase(tmp, (db) =>
      db.prepare("SELECT metadata_json FROM audit_log WHERE action IN ('memory_candidate.approved', 'memory_card.upserted')").all()
    );
    assert(auditRows.some((row) => row.metadata_json.includes("product")), "audit log should include reviewer role metadata");
  });
}

function cardForGraph(id, claim, evidence) {
  return {
    id,
    type: "integration_blocker",
    claim,
    status: "approved",
    owner: "FDE",
    severity: "high",
    confidence: 0.8,
    customers: ["graph-co"],
    deployments: [],
    entities: { systems: ["erp"], integrations: ["firewall"], stakeholders: [] },
    appliesWhen: ["erp", "firewall"],
    evidence: [evidence],
    evidenceIds: [evidence.id],
    conflicts: [],
    recurrenceCount: 1,
    approvedBy: "test",
    approvedAt: "2026-01-03T00:00:00.000Z",
    lastSeenAt: "2026-01-03T00:00:00.000Z",
    version: 1,
  };
}

async function testCliSmokeAndIncrementalFolderSync() {
  await withTmp(async (tmp) => {
    fs.mkdirSync("exports/acme", { recursive: true });
    fs.writeFileSync(
      "exports/acme/kickoff.md",
      [
        "Outcome: reduce invoice exceptions from two days to one hour.",
        "Sponsor: CFO. Champion: AP manager. Operator: Lina on invoice desk. IT partner: BluePeak.",
        "Workflow: operator checks invoice, vendor, PO, approval route, and GL code.",
        "Hidden workaround: Lina keeps approval overrides in a spreadsheet.",
        "Risk: ERP is on-prem and API access needs firewall approval.",
        "First slice: one invoice type end-to-end on real data with human review.",
        "Eval: correct vendor, PO, GL code, and rejection reason.",
        "Product gap: platform should capture operator correction reasons as eval cases.",
      ].join("\n")
    );

    await main(["init"]);
    await main(["onboard", "Acme Finance", "--path", "exports/acme", "--tags", "erp,invoice", "--approve-all"]);
    const cardsAfterOnboard = loadCards({ customer: "acme-finance" }).length;
    const candidatesAfterOnboard = withDatabase(tmp, (db) => db.prepare("SELECT COUNT(*) AS count FROM memory_candidates").get().count);
    await main(["sync", "Acme Finance"]);
    assert.equal(loadCards({ customer: "acme-finance" }).length, cardsAfterOnboard, "duplicate sync must not duplicate approved memory");
    assert.equal(
      withDatabase(tmp, (db) => db.prepare("SELECT COUNT(*) AS count FROM memory_candidates").get().count),
      candidatesAfterOnboard,
      "duplicate sync must not duplicate memory candidates"
    );
    await main(["changes", "Acme Finance"]);
    const duplicateChanges = fs.readFileSync("memory/changes/acme-finance-changes.md", "utf8");
    assert(duplicateChanges.includes("No meaningful changes since the last sync."), "duplicate sync should produce an empty changes digest");
    await main(["preflight", "--segment", "finance", "--integration", "erp", "--system", "firewall"]);
    await main(["product-digest"]);
    await main(["sales-risks", "--integration", "erp"]);
    await main(["brief", "Acme Finance"]);
    await main(["patterns", "Acme Finance"]);
    await main(["gaps"]);
    await main(["status"]);

    const brief = fs.readFileSync("briefs/acme-finance.md", "utf8");
    assert(brief.includes("Acme Finance Deployment Brief"));
    assert(brief.includes("Integration Risks"));
    assert(brief.includes("Product-Gap Candidates"));
    assert(fs.existsSync("memory/review.md"));
    assert(fs.readdirSync("memory/candidates").some((file) => file.endsWith(".json")));
    assert(fs.readdirSync("memory/cards").some((file) => file.endsWith(".json")));
    assert(fs.readdirSync("memory/clusters").some((file) => file.endsWith(".json")));
    assert(fs.existsSync("memory/preflight/finance-erp-firewall-preflight.md"));
    assert(fs.existsSync("memory/product-digest.md"));
    assert(fs.existsSync("memory/sales-risks.md"));
    assert(fs.existsSync("memory/patterns/index.md"));
    assert(fs.existsSync("memory/gaps.md"));
    assert(fs.existsSync(".fieldmemo/connections.json"));
    assert(fs.existsSync(databasePath(tmp)));

    const dbCounts = withDatabase(tmp, (db) => ({
      sources: db.prepare("SELECT COUNT(*) AS count FROM source_traces").get().count,
      chunks: db.prepare("SELECT COUNT(*) AS count FROM chunks").get().count,
      cards: db.prepare("SELECT COUNT(*) AS count FROM memory_cards").get().count,
      edges: db.prepare("SELECT COUNT(*) AS count FROM graph_edges").get().count,
      syncState: db.prepare("SELECT COUNT(*) AS count FROM sync_state").get().count,
    }));
    assert(dbCounts.sources >= 1);
    assert(dbCounts.chunks >= 1);
    assert(dbCounts.cards >= 1);
    assert(dbCounts.edges >= 1);
    assert(dbCounts.syncState >= 1);

    for (const card of loadCards({ customer: "acme-finance" })) {
      assert(card.evidence && card.evidence.length, "approved card must have evidence");
      assert.deepEqual(validateEvidenceSources(card.evidence), [], "card evidence must point to stored source traces");
    }

    fs.writeFileSync(
      "exports/acme/conflict.md",
      [
        "Update: ERP API access is unblocked after firewall approval.",
        "Mitigation: the IT partner approved the firewall rule and sandbox credential.",
      ].join("\n")
    );
    const sourceCountBeforeChange = withDatabase(tmp, (db) => db.prepare("SELECT COUNT(*) AS count FROM source_traces").get().count);
    await main(["sync", "Acme Finance"]);
    assert.equal(
      withDatabase(tmp, (db) => db.prepare("SELECT COUNT(*) AS count FROM source_traces").get().count),
      sourceCountBeforeChange + 1,
      "folder incremental sync must import only changed/new files"
    );
    await main(["review", "Acme Finance", "--approve-all"]);
    const conflictingCards = loadCards({ customer: "acme-finance" }).filter((card) => (card.conflicts || []).length);
    assert(conflictingCards.length >= 1, "newer conflicting evidence must be represented on approved memory");
    assert(
      conflictingCards.some((card) => card.conflicts.some((conflict) => ["contradicts", "supersedes"].includes(conflict.type))),
      "conflict type must be explicit"
    );

    const answer = await answerQuestion("acme-finance", loadSources("acme-finance"), "What are the integration risks?", { provider: "none" });
    assert(answer.includes("## Direct answer"));
    assert(answer.includes("## Cited evidence"));
    assert(answer.includes("## Known conflicts"));
    assert(answer.includes("## Missing information"));
    assert(answer.includes("## Recommended FDE action"));
    assert(answer.includes("## Confidence"));
    assert(answer.includes("## Freshness"));
  });
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
