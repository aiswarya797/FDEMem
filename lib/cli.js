const readline = require("readline");
const fs = require("fs");
const path = require("path");
const { syncConnection } = require("./connectors");
const { importPath } = require("./importers");
const { answerQuestion, writeBrief, writeGaps, writePatterns } = require("./synthesis");
const { initWorkspace, listConnections, loadSources, saveConnection, addSource } = require("./store");
const {
  approveCandidate,
  artifactCandidates,
  extractMemoryCandidates,
  loadCandidates,
  loadCards,
  markLocalOnlyCandidate,
  memoryStats,
  rejectCandidate,
  writeChangesDigest,
  writeMemoryLessons,
  writeMemoryGaps,
  writeMemoryPatterns,
  writePreflight,
  writeProductDigest,
  writeSalesRisks,
} = require("./memory");
const { parseFlags, relativeToCwd, slugify, splitCsv } = require("./util");
const { startServer } = require("./server");
const { getSyncState, recordSyncState, validateEvidenceSources } = require("./db");

async function main(argv) {
  const [command, ...rest] = argv;
  if (!command || command === "help" || command === "--help" || command === "-h") {
    printHelp();
    return;
  }
  if (command === "--version" || command === "-v") {
    console.log("fieldmemo 0.1.0");
    return;
  }
  if (command === "init") return cmdInit();
  if (command === "onboard") return cmdOnboard(rest);
  if (command === "import" || command === "add") return cmdImport(rest);
  if (command === "connect") return cmdConnect(rest);
  if (command === "connections") return cmdConnections();
  if (command === "sync") return cmdSync(rest);
  if (command === "demo") return cmdDemo(rest);
  if (command === "extract") return cmdExtract(rest);
  if (command === "review") return cmdReview(rest);
  if (command === "preflight") return cmdPreflight(rest);
  if (command === "changes") return cmdChanges(rest);
  if (command === "product-digest") return cmdProductDigest(rest);
  if (command === "sales-risks") return cmdSalesRisks(rest);
  if (command === "brief") return cmdBrief(rest);
  if (command === "lessons") return cmdLessons(rest);
  if (command === "patterns") return cmdPatterns(rest);
  if (command === "gaps") return cmdGaps(rest);
  if (command === "chat") return cmdChat(rest);
  if (command === "serve") return cmdServe(rest);
  if (command === "export") return cmdExport(rest);
  if (command === "backup") return cmdBackup(rest);
  if (command === "status") return cmdStatus(rest);
  throw new Error(`unknown command: ${command}`);
}

function printHelp() {
  console.log(`fieldmemo - local-first deployment memory for FDEs

Usage:
  fieldmemo init
  fieldmemo onboard <customer> [--path ./exports/acme] [--slack-channel C123] [--approve-all]
  fieldmemo sync [customer]
  fieldmemo preflight [customer]
  fieldmemo changes [customer]
  fieldmemo lessons [customer]
  fieldmemo patterns [--confirmed]
  fieldmemo brief [customer] [--llm]

Daily flow:
  fieldmemo onboard acme
  fieldmemo preflight acme
  fieldmemo review acme --for preflight
  fieldmemo changes acme
  fieldmemo review acme --for changes
  fieldmemo lessons acme
  fieldmemo sync acme
  fieldmemo brief acme

Connector flags for onboard:
  --path ./exports/acme          import local notes/exports
  --slack-channel C123           sync Slack channel history
  --linear-team ENG              sync Linear team issues
  --notion                       search Notion for customer name
  --github-repo owner/repo       search GitHub issues/PRs

Environment auto-detect:
  NOTION_API_KEY, LINEAR_API_KEY, GITHUB_TOKEN are used by onboard when present.
  Slack needs --slack-channel or FIELDMEMO_SLACK_CHANNEL.

Advanced:
  fieldmemo import <path> --customer acme [--deployment acme-q2] [--tags erp,sso]
  fieldmemo connect <folder|slack|linear|notion|github> --customer acme [options]
  fieldmemo sync [--customer acme] [--deployment acme-q2]
  fieldmemo extract --customer acme [--deployment acme-q2]
  fieldmemo review [--customer acme] [--approve-all|--reject-all]
  fieldmemo review [--customer acme] --for preflight|changes|product-digest|sales-risks
  fieldmemo preflight [customer] [--segment logistics] [--integration netsuite] [--system okta]
  fieldmemo changes [customer]
  fieldmemo product-digest [--since 30d]
  fieldmemo sales-risks [--integration netsuite]
  fieldmemo demo
  fieldmemo chat --customer acme [--provider openai|anthropic|ollama]
  fieldmemo serve --customer acme [--port 4738]
  fieldmemo export [--out fieldmemo-export]
  fieldmemo backup verify
  fieldmemo brief --customer acme [--llm]
  fieldmemo lessons [--customer acme]
  fieldmemo patterns [--customer acme]
  fieldmemo gaps [--customer acme]

LLM:
  Set OPENAI_API_KEY, ANTHROPIC_API_KEY, or OLLAMA_HOST.
`);
}

function cmdInit() {
  initWorkspace();
  console.log("initialized fieldmemo workspace");
}

async function cmdOnboard(argv) {
  const { args, flags } = parseFlags(argv);
  const customer = customerFrom(args, flags);
  if (!customer) throw new Error("customer required. Example: fieldmemo onboard acme");
  initWorkspace();

  const added = ensureCustomerConnections(customer, flags);
  if (added.length) console.log(`configured ${added.length} connector(s): ${added.map((item) => item.type).join(", ")}`);
  const connections = listConnections().filter((item) => item.customer === customer);
  if (!connections.length) {
    console.log(`no connectors found for ${customer}`);
    console.log(`try: fieldmemo onboard ${customer} --path ./exports/${customer}`);
    console.log("or add tokens: NOTION_API_KEY, LINEAR_API_KEY, GITHUB_TOKEN");
    return;
  }

  const counts = await syncCustomerConnections(connections, flags);
  const sources = loadSources(customer);
  const extracted = sources.length ? extractMemoryCandidates(sources, { customer }) : { created: 0, skipped: 0, reviewPath: null };
  const pending = artifactCandidates(flags.for, loadCandidates({ customer, status: "candidate" }), { customer });
  let reviewed = { approved: 0, rejected: 0, skipped: pending.length };
  if (flags["approve-all"]) {
    for (const candidate of pending) approveCandidate(candidate, reviewUpdates(flags));
    reviewed = { approved: pending.length, rejected: 0, skipped: 0 };
  } else if (pending.length && process.stdin.isTTY && !flags["no-review"]) {
    reviewed = await reviewCandidates(pending, flags);
  }

  console.log(`synced ${counts.imported} new trace(s), skipped ${counts.skipped}`);
  console.log(`extracted ${extracted.created} memory candidate(s)`);
  if (reviewed.approved) console.log(`approved ${reviewed.approved} memory card(s)`);
  if (pending.length && !reviewed.approved && !reviewed.rejected) {
    console.log(`review queue: ${relativeToCwd(extracted.reviewPath)}`);
    console.log(`review for preflight: fieldmemo review ${customer} --for preflight`);
  }
  console.log(`next: fieldmemo preflight ${customer}`);
  console.log(`next: fieldmemo patterns ${customer}`);
  console.log(`next: fieldmemo brief ${customer}`);
}

async function cmdImport(argv) {
  const { args, flags } = parseFlags(argv);
  const input = args[0];
  if (!input) throw new Error("import path required");
  if (!flags.customer) throw new Error("--customer required");
  initWorkspace();
  const items = importPath(input, { customer: flags.customer, tags: flags.tags || "" });
  const counts = ingestItems(items, { deployment: flags.deployment, permissionsScope: flags["permissions-scope"] || flags.permission || "local" });
  console.log(`imported ${counts.imported}, skipped ${counts.skipped}`);
}

function cmdConnect(argv) {
  const { args, flags } = parseFlags(argv);
  const type = args[0];
  if (!type) throw new Error("connection type required");
  if (!flags.customer) throw new Error("--customer required");
  const connection = {
    type,
    customer: slugify(flags.customer),
    tags: flags.tags || "",
  };
  if (flags.deployment) connection.deployment = slugify(flags.deployment);
  if (type === "folder") {
    if (!flags.path) throw new Error("folder connection needs --path");
    connection.path = path.resolve(flags.path);
  } else if (type === "slack") {
    connection.channel = flags.channel;
    connection.tokenEnv = flags["token-env"] || "SLACK_BOT_TOKEN";
    connection.limit = flags.limit || 100;
  } else if (type === "linear") {
    connection.teamKey = flags["team-key"] || flags.team;
    connection.tokenEnv = flags["token-env"] || "LINEAR_API_KEY";
    connection.limit = flags.limit || 50;
  } else if (type === "notion") {
    connection.query = flags.query || flags.customer;
    connection.tokenEnv = flags["token-env"] || "NOTION_API_KEY";
    connection.limit = flags.limit || 20;
  } else if (type === "github") {
    connection.repo = flags.repo;
    connection.query = flags.query || flags.customer;
    connection.tokenEnv = flags["token-env"] || "GITHUB_TOKEN";
    connection.limit = flags.limit || 50;
  } else {
    throw new Error(`unsupported connection type: ${type}`);
  }
  const saved = saveConnection(connection);
  console.log(`saved ${saved.type} connection ${saved.id} for ${saved.customer}`);
}

function cmdConnections() {
  const connections = listConnections();
  if (!connections.length) {
    console.log("no connections configured");
    return;
  }
  for (const item of connections) {
    console.log(`${item.id} ${item.type} customer=${item.customer}`);
  }
}

function ensureCustomerConnections(customer, flags = {}) {
  const existing = listConnections().filter((item) => item.customer === customer);
  const added = [];
  const seen = new Set(existing.map(connectionKey));
  const maybeSave = (connection) => {
    const key = connectionKey(connection);
    if (seen.has(key)) return;
    seen.add(key);
    added.push(saveConnection(connection));
  };

  const folder = flags.path || flags.folder || firstExistingPath([path.join("exports", customer), path.join("imports", customer)]);
  if (folder) {
    maybeSave({
      type: "folder",
      customer,
      path: path.resolve(folder),
      tags: flags.tags || "",
      permissionsScope: flags["permissions-scope"] || flags.permission || "local",
      deployment: flags.deployment ? slugify(flags.deployment) : null,
    });
  }

  const slackChannel = flags["slack-channel"] || flags.slack || process.env.FIELDMEMO_SLACK_CHANNEL;
  if (slackChannel) {
    maybeSave({
      type: "slack",
      customer,
      channel: slackChannel,
      tokenEnv: flags["slack-token-env"] || flags["token-env"] || "SLACK_BOT_TOKEN",
      limit: flags.limit || 100,
      tags: flags.tags || "",
      permissionsScope: flags["permissions-scope"] || flags.permission || "local",
      deployment: flags.deployment ? slugify(flags.deployment) : null,
    });
  }

  if (flags.notion || process.env.NOTION_API_KEY) {
    maybeSave({
      type: "notion",
      customer,
      query: flags["notion-query"] || flags.query || customer,
      tokenEnv: flags["notion-token-env"] || "NOTION_API_KEY",
      limit: flags["notion-limit"] || flags.limit || 20,
      tags: flags.tags || "",
      permissionsScope: flags["permissions-scope"] || flags.permission || "local",
      deployment: flags.deployment ? slugify(flags.deployment) : null,
    });
  }

  if (flags["linear-team"] || flags["team-key"] || process.env.LINEAR_API_KEY) {
    maybeSave({
      type: "linear",
      customer,
      teamKey: flags["linear-team"] || flags["team-key"] || flags.team || null,
      query: flags.query || customer,
      tokenEnv: flags["linear-token-env"] || "LINEAR_API_KEY",
      limit: flags["linear-limit"] || flags.limit || 50,
      tags: flags.tags || "",
      permissionsScope: flags["permissions-scope"] || flags.permission || "local",
      deployment: flags.deployment ? slugify(flags.deployment) : null,
    });
  }

  if (flags["github-repo"] || flags.repo || process.env.GITHUB_TOKEN) {
    maybeSave({
      type: "github",
      customer,
      repo: flags["github-repo"] || flags.repo || null,
      query: flags["github-query"] || flags.query || customer,
      tokenEnv: flags["github-token-env"] || "GITHUB_TOKEN",
      limit: flags["github-limit"] || flags.limit || 50,
      tags: flags.tags || "",
      permissionsScope: flags["permissions-scope"] || flags.permission || "local",
      deployment: flags.deployment ? slugify(flags.deployment) : null,
    });
  }

  return added;
}

async function syncCustomerConnections(connections, flags = {}) {
  let imported = 0;
  let skipped = 0;
  for (const connection of connections) {
    console.log(`sync ${connection.type} customer=${connection.customer}`);
    const items = await syncConnection(connection, { syncState: getSyncState(connection) });
    const counts = ingestItems(items, {
      deployment: flags.deployment || connection.deployment,
      permissionsScope: connection.permissionsScope || flags["permissions-scope"] || flags.permission || "local",
    });
    recordSyncState(connection, { ...counts, ...(items.sync || {}) });
    imported += counts.imported;
    skipped += counts.skipped;
  }
  return { imported, skipped };
}

function connectionKey(connection) {
  return [
    connection.type,
    connection.customer,
    connection.path,
    connection.channel,
    connection.teamKey,
    connection.query,
    connection.repo,
  ]
    .filter(Boolean)
    .join("|");
}

function firstExistingPath(candidates) {
  return candidates.find((candidate) => fs.existsSync(candidate)) || null;
}

async function cmdSync(argv) {
  const { args, flags } = parseFlags(argv);
  initWorkspace();
  const customer = customerFrom(args, flags);
  if (customer) ensureCustomerConnections(customer, flags);
  const connections = listConnections().filter((item) => !customer || item.customer === customer);
  if (!connections.length) throw new Error("no matching connections. Run fieldmemo connect first.");
  const { imported, skipped } = await syncCustomerConnections(connections, flags);
  const sources = loadSources(customer || null);
  const extracted = sources.length ? extractMemoryCandidates(sources, { customer }) : { created: 0, skipped: 0, reviewPath: null };
  console.log(`imported ${imported}, skipped ${skipped}`);
  console.log(`extracted ${extracted.created}, memory skipped ${extracted.skipped}`);
  if (extracted.reviewPath) console.log(relativeToCwd(extracted.reviewPath));
}

async function cmdDemo(_argv) {
  initWorkspace();
  const packagedSample = path.join(__dirname, "..", "samples", "northstar");
  const sample = path.join(process.cwd(), "samples", "northstar");
  if (!fs.existsSync(sample)) {
    fs.mkdirSync(path.dirname(sample), { recursive: true });
    fs.cpSync(packagedSample, sample, { recursive: true });
  }
  const items = importPath(sample, {
    customer: "northstar-logistics",
    tags: "erp,sales-orders,operator-shadowing",
  });
  const counts = ingestItems(items, { deployment: "northstar-q1" });
  const sources = loadSources("northstar-logistics");
  const extracted = extractMemoryCandidates(sources, { customer: "northstar-logistics", deployment: "northstar-q1" });
  const preflightProfile = { customer: "northstar-logistics", segment: "logistics", integration: "business-central", system: "erp" };
  const preflight = writePreflight(preflightProfile);
  const reviewCount = artifactCandidates("preflight", loadCandidates({ customer: "northstar-logistics", status: "candidate" }), preflightProfile).length;
  const out = await writeBrief("northstar-logistics", sources, {
    out: path.join(process.cwd(), "examples", "northstar-logistics-brief.md"),
    llm: false,
  });
  writeMemoryGaps();
  console.log(`demo imported ${counts.imported}, skipped ${counts.skipped}`);
  console.log(`demo extracted ${extracted.created} pending memory candidate(s)`);
  console.log(`preflight review queue: ${reviewCount} artifact-relevant candidate(s)`);
  console.log(relativeToCwd(preflight));
  console.log(relativeToCwd(out));
}

function cmdExtract(argv) {
  const { flags } = parseFlags(argv);
  initWorkspace();
  const customer = flags.customer ? slugify(flags.customer) : null;
  const sources = loadSources(customer);
  if (!sources.length) throw new Error(customer ? `no sources found for ${customer}` : "no sources found");
  const result = extractMemoryCandidates(sources, {
    customer,
    deployment: flags.deployment ? slugify(flags.deployment) : null,
  });
  console.log(`extracted ${result.created}, skipped ${result.skipped}`);
  console.log(relativeToCwd(result.reviewPath));
}

async function cmdReview(argv) {
  const { args, flags } = parseFlags(argv);
  initWorkspace();
  const filter = {
    customer: customerFrom(args, flags) || null,
    deployment: flags.deployment ? slugify(flags.deployment) : null,
    status: "candidate",
  };
  const pending = artifactCandidates(flags.for, loadCandidates(filter), filter);
  if (!pending.length) {
    console.log(flags.for ? `no pending memory candidates for ${flags.for}` : "no pending memory candidates");
    return;
  }
  if (flags["approve-all"]) {
    for (const candidate of pending) approveCandidate(candidate, reviewUpdates(flags));
    console.log(`approved ${pending.length} memory candidate(s)`);
    return;
  }
  if (flags["reject-all"]) {
    for (const candidate of pending) rejectCandidate(candidate);
    console.log(`rejected ${pending.length} memory candidate(s)`);
    return;
  }
  const result = await reviewCandidates(pending, flags);
  console.log(`approved ${result.approved}, rejected ${result.rejected}`);
}

function cmdPreflight(argv) {
  const { args, flags } = parseFlags(argv);
  const customer = customerFrom(args, flags);
  initWorkspace();
  const out = writePreflight({
    customer: customer || null,
    segment: flags.segment ? slugify(flags.segment) : null,
    integration: flags.integration ? slugify(flags.integration) : null,
    system: flags.system ? slugify(flags.system) : null,
    deployment: flags.deployment ? slugify(flags.deployment) : null,
    query: flags.query || null,
    out: flags.out,
  });
  console.log(relativeToCwd(out));
}

function cmdChanges(argv) {
  const { args, flags } = parseFlags(argv);
  const customer = customerFrom(args, flags);
  initWorkspace();
  const noRecentChanges = !flags.all && noRecentSyncChanges(customer);
  const out = writeChangesDigest({
    customer: customer || null,
    segment: flags.segment ? slugify(flags.segment) : null,
    integration: flags.integration ? slugify(flags.integration) : null,
    system: flags.system ? slugify(flags.system) : null,
    deployment: flags.deployment ? slugify(flags.deployment) : null,
    query: flags.query || null,
    noRecentChanges,
    all: Boolean(flags.all),
    out: flags.out,
  });
  console.log(relativeToCwd(out));
}

function noRecentSyncChanges(customer) {
  const connections = listConnections().filter((item) => !customer || item.customer === customer);
  if (!connections.length) return false;
  const states = connections.map((connection) => getSyncState(connection)).filter(Boolean);
  if (!states.length) return false;
  return states.every((state) => Number(state.importedCount || 0) === 0);
}

function cmdProductDigest(argv) {
  const { flags } = parseFlags(argv);
  initWorkspace();
  const out = writeProductDigest({ since: flags.since, out: flags.out, includeUnreviewedProduct: Boolean(flags["include-unreviewed-product"]) });
  console.log(relativeToCwd(out));
}

function cmdSalesRisks(argv) {
  const { flags } = parseFlags(argv);
  initWorkspace();
  const out = writeSalesRisks({
    customer: flags.customer ? slugify(flags.customer) : null,
    segment: flags.segment ? slugify(flags.segment) : null,
    integration: flags.integration ? slugify(flags.integration) : null,
    system: flags.system ? slugify(flags.system) : null,
    query: flags.query || null,
    out: flags.out,
  });
  console.log(relativeToCwd(out));
}

function cmdLessons(argv) {
  const { args, flags } = parseFlags(argv);
  const customer = customerFrom(args, flags);
  if (loadCards(customer ? { customer } : {}).length) {
    console.log(relativeToCwd(writeMemoryLessons(customer ? { customer } : {})));
    return;
  }
  console.log(relativeToCwd(writeMemoryLessons(customer ? { customer } : {})));
}

async function cmdBrief(argv) {
  const { args, flags } = parseFlags(argv);
  const customer = customerFrom(args, flags);
  if (!customer) throw new Error("customer required. Example: fieldmemo brief acme");
  const sources = loadSources(customer);
  if (!sources.length) throw new Error(`no sources found for ${customer}`);
  const out = await writeBrief(customer, sources, {
    out: flags.out ? path.resolve(flags.out) : undefined,
    llm: Boolean(flags.llm),
    provider: flags.provider || "auto",
    model: flags.model,
  });
  console.log(relativeToCwd(out));
}

function cmdPatterns(argv) {
  const { args, flags } = parseFlags(argv);
  const customer = customerFrom(args, flags);
  if (loadCards(customer ? { customer } : {}).length) {
    console.log(relativeToCwd(writeMemoryPatterns(customer ? { customer } : {})));
    return;
  }
  const sources = loadSources(customer || null);
  if (!sources.length) throw new Error("no sources found");
  console.log(relativeToCwd(writePatterns(sources)));
}

function cmdGaps(argv) {
  const { args, flags } = parseFlags(argv);
  const customer = customerFrom(args, flags);
  if (loadCards(customer ? { customer } : {}).length) {
    console.log(relativeToCwd(writeMemoryGaps(customer ? { customer } : {})));
    return;
  }
  const sources = loadSources(customer || null);
  if (!sources.length) throw new Error("no sources found");
  console.log(relativeToCwd(writeGaps(sources)));
}

async function cmdChat(argv) {
  const { flags } = parseFlags(argv);
  if (!flags.customer) throw new Error("--customer required");
  const customer = slugify(flags.customer);
  const sources = loadSources(customer);
  if (!sources.length) throw new Error(`no sources found for ${customer}`);
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  console.log(`fieldmemo chat for ${customer}. Type "exit" to quit.`);
  while (true) {
    const question = await ask(rl, "> ");
    if (!question || ["exit", "quit"].includes(question.trim().toLowerCase())) break;
    const answer = await answerQuestion(customer, sources, question, {
      provider: flags.provider || "auto",
      model: flags.model,
    });
    console.log(`\n${answer}\n`);
  }
  rl.close();
}

function cmdServe(argv) {
  const { flags } = parseFlags(argv);
  if (!flags.customer) throw new Error("--customer required");
  const customer = slugify(flags.customer);
  const sources = loadSources(customer);
  if (!sources.length) throw new Error(`no sources found for ${customer}`);
  startServer({
    customer,
    sources,
    port: Number(flags.port || 4738),
    provider: flags.provider || "auto",
    model: flags.model,
  });
}

function cmdExport(argv) {
  const { flags } = parseFlags(argv);
  initWorkspace();
  const out = path.resolve(flags.out || "fieldmemo-export");
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(
    path.join(out, "manifest.json"),
    JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        sources: loadSources(null).length,
        candidates: loadCandidates({}).length,
        cards: loadCards({}).length,
      },
      null,
      2
    ) + "\n"
  );
  fs.writeFileSync(path.join(out, "sources.json"), JSON.stringify(loadSources(null), null, 2) + "\n");
  fs.writeFileSync(path.join(out, "candidates.json"), JSON.stringify(loadCandidates({}), null, 2) + "\n");
  fs.writeFileSync(path.join(out, "cards.json"), JSON.stringify(loadCards({}), null, 2) + "\n");
  fs.writeFileSync(
    path.join(out, "README.md"),
    [
      "# Fieldmemo Export",
      "",
      "Portable export of local source traces, memory candidates, and approved memory cards.",
      "",
      "Run `fieldmemo backup verify` in the source workspace to check evidence integrity.",
      "",
    ].join("\n")
  );
  console.log(relativeToCwd(out));
}

function cmdBackup(argv) {
  const { args } = parseFlags(argv);
  if (args[0] !== "verify") throw new Error("usage: fieldmemo backup verify");
  initWorkspace();
  const issues = [];
  for (const card of loadCards({})) {
    const missing = validateEvidenceSources(card.evidence || []);
    if (missing.length) issues.push(`card ${card.id}: ${missing.join(", ")}`);
  }
  for (const candidate of loadCandidates({})) {
    if (!candidate.evidence?.length) issues.push(`candidate ${candidate.id}: no-evidence`);
    else {
      const missing = validateEvidenceSources(candidate.evidence || []);
      if (missing.length) issues.push(`candidate ${candidate.id}: ${missing.join(", ")}`);
    }
  }
  if (issues.length) {
    console.log("backup verification failed");
    for (const issue of issues) console.log(`- ${issue}`);
    process.exitCode = 1;
    return;
  }
  console.log("backup verification passed");
}

function cmdStatus(argv) {
  const { flags } = parseFlags(argv);
  const sources = loadSources(flags.customer ? slugify(flags.customer) : null);
  const byCustomer = new Map();
  for (const source of sources) byCustomer.set(source.customer, (byCustomer.get(source.customer) || 0) + 1);
  console.log(`sources: ${sources.length}`);
  for (const [customer, count] of byCustomer.entries()) console.log(`- ${customer}: ${count}`);
  console.log(`connections: ${listConnections().length}`);
  const stats = memoryStats();
  console.log(`memory candidates: ${stats.candidates} (${stats.pendingCandidates} pending)`);
  console.log(`memory cards: ${stats.cards}`);
  console.log(`pattern clusters: ${stats.clusters}`);
}

function ingestItems(items, overrides = {}) {
  let imported = 0;
  let skipped = 0;
  for (const item of items) {
    const result = addSource({
      ...item,
      permissionsScope: overrides.permissionsScope || item.permissionsScope,
      deployment: overrides.deployment || item.deployment,
    });
    if (result.skipped) skipped += 1;
    else imported += 1;
  }
  return { imported, skipped };
}

async function reviewCandidates(pending, flags = {}) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  let approved = 0;
  let rejected = 0;
  let skipped = 0;
  try {
    for (const candidate of pending) {
      console.log("");
      console.log(`${candidate.id} ${candidate.type} customer=${candidate.customer}`);
      console.log(`claim: ${candidate.claim}`);
      console.log(`severity: ${candidate.severity || "medium"} confidence=${candidate.confidence || "unknown"} owner=${candidate.owner || candidate.suggestedOwner || "FDE"}`);
      if (candidate.whyItMatters) console.log(`why: ${candidate.whyItMatters}`);
      if (candidate.nextAction) console.log(`next: ${candidate.nextAction}`);
      for (const evidence of candidate.evidence || []) console.log(`evidence: ${evidence.quote} [${evidence.sourceTraceId}]`);
      const answer = (await ask(rl, "[a]pprove [e]dit+approve [r]eject [l]ocal-only [s]kip [q]uit > ")).trim().toLowerCase();
      if (answer === "q" || answer === "quit") {
        skipped += 1;
        break;
      }
      if (answer === "r" || answer === "reject") {
        rejectCandidate(candidate);
        rejected += 1;
      } else if (answer === "e" || answer === "edit") {
        const claim = await ask(rl, "new claim > ");
        approveCandidate(candidate, { ...reviewUpdates(flags), claim: claim.trim() || candidate.claim });
        approved += 1;
      } else if (answer === "a" || answer === "approve") {
        approveCandidate(candidate, reviewUpdates(flags));
        approved += 1;
      } else if (answer === "l" || answer === "local" || answer === "local-only") {
        markLocalOnlyCandidate(candidate, reviewUpdates(flags));
        skipped += 1;
      } else {
        skipped += 1;
      }
    }
  } finally {
    rl.close();
  }
  return { approved, rejected, skipped };
}

function customerFrom(args, flags) {
  return slugify(flags.customer || args[0] || "");
}

function ask(rl, prompt) {
  return new Promise((resolve) => rl.question(prompt, resolve));
}

function reviewUpdates(flags = {}) {
  return {
    approvedBy: flags.by || flags.reviewer || "local-fde",
    reviewedBy: flags.by || flags.reviewer || "local-fde",
    role: flags.role || flags["review-role"] || "fde",
    reason: flags.reason || flags["review-reason"] || "",
    scope: flags.scope || flags["review-scope"] || "deployment",
    expiresAt: flags.expires || flags["expires-at"] || flags["revalidate-after"] || null,
  };
}

module.exports = { main };
