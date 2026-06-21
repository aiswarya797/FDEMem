const fs = require("fs");
const path = require("path");
const { complete, detectProvider } = require("./llm");
const { redactForContext } = require("./redaction");
const {
  SECTION_DEFS,
  PATTERNS,
  evidenceMarkdown,
  hybridRetrieve,
  pickEvidence,
  relevantSources,
  renderRetrievalAnswer,
  retrievalPromptContext,
} = require("./retrieval");
const { ensureDir, humanize, nowIso } = require("./util");

function renderHeuristicBrief(customer, sources) {
  const lines = [
    `# ${humanize(customer)} Deployment Brief`,
    "",
    `Generated: ${nowIso()}`,
    "",
    "This brief is generated from local deployment context. Treat it as a working draft for FDE review, not truth.",
    "",
    "## Source Map",
  ];
  for (const source of sources) {
    const url = source.url ? ` ${source.url}` : "";
    lines.push(`- [${source.id}] ${source.tool}: ${source.title}${url}`);
  }
  lines.push("");
  for (const section of SECTION_DEFS) {
    const evidence = pickEvidence(sources, section.keywords, 6);
    lines.push(`## ${section.heading}`);
    lines.push(...evidenceMarkdown(evidence));
    if (evidence.length < 2) {
      lines.push("");
      lines.push("Questions to close:");
      for (const question of section.questions) lines.push(`- ${question}`);
    }
    lines.push("");
  }
  lines.push("## Next FDE Actions");
  lines.push(...nextActions(sources));
  lines.push("", "## Copy-Ready Handoff Blocks", "");
  lines.push(...copyReadyHandoffBlocks(customer, sources));
  return `${lines.join("\n").trim()}\n`;
}

async function renderLlmBrief(customer, sources, options = {}) {
  const context = sources
    .slice(0, 30)
    .map((source) => redactForContext(`[${source.id}] ${source.tool}: ${source.title}\n${source.body.slice(0, 5000)}`))
    .join("\n\n---\n\n");
  const system = [
    "You are an expert Forward Deployed Engineer writing a deployment discovery brief.",
    "Use only provided context. Cite source IDs like [S123abcd].",
    "Be skeptical. Separate operator reality from champion summary.",
    "If evidence is missing, write concrete questions to close.",
  ].join(" ");
  const prompt = `Customer: ${customer}

Write a Markdown deployment brief with these sections:
- Outcome And Done Definition
- Stakeholder Map: sponsor, champion, operators, IT partner
- Real Workflow And Hidden Workarounds
- Systems Data And Access Checklist
- Integration Risks
- First End-To-End Slice
- Eval Criteria And Feedback Loop
- Reusable Patterns Found
- Product-Gap Candidates
- Open Questions
- Next FDE Actions

Context:
${context}`;
  return complete({
    provider: options.provider,
    model: options.model,
    system,
    messages: [{ role: "user", content: prompt }],
  });
}

async function writeBrief(customer, sources, options = {}) {
  const useLlm = options.llm && detectProvider(options.provider) !== "none";
  const markdown = useLlm ? await renderLlmBrief(customer, sources, options) : renderHeuristicBrief(customer, sources);
  const out = options.out || path.join(process.cwd(), "briefs", `${customer}.md`);
  ensureDir(path.dirname(out));
  fs.writeFileSync(out, markdown);
  return out;
}

function writePatterns(sources) {
  const dir = path.join(process.cwd(), "memory", "patterns");
  ensureDir(dir);
  const index = ["# Implementation Pattern Index", "", "Generated from local deployment context.", ""];
  for (const [name, keywords] of Object.entries(PATTERNS)) {
    const evidence = pickEvidence(sources, keywords, 8);
    if (!evidence.length) continue;
    const file = path.join(dir, `${name}.md`);
    fs.writeFileSync(
      file,
      [`# ${humanize(name)}`, "", "## Evidence", ...evidenceMarkdown(evidence), "", "## Reuse Questions", "- What is reusable?", "- What is customer-specific?", "- What should become product default?"].join("\n") + "\n"
    );
    index.push(`- [${humanize(name)}](${name}.md): ${evidence.length} signal(s)`);
  }
  if (index.length === 4) index.push("No patterns found yet.");
  fs.writeFileSync(path.join(dir, "index.md"), `${index.join("\n")}\n`);
  return path.join(dir, "index.md");
}

function writeGaps(sources) {
  const section = SECTION_DEFS.find((item) => item.heading === "Product-Gap Candidates");
  const evidence = pickEvidence(sources, section.keywords, 30);
  const out = path.join(process.cwd(), "memory", "gaps.md");
  ensureDir(path.dirname(out));
  const lines = ["# Product-Gap Signals", "", "Generated from local deployment context.", ""];
  if (evidence.length) lines.push(...evidenceMarkdown(evidence));
  else lines.push("No product-gap signals found yet.");
  lines.push("", "## Triage Questions", "- Is this a one-off customer quirk or recurring platform gap?", "- What primitive/default would prevent repeat work?");
  fs.writeFileSync(out, `${lines.join("\n")}\n`);
  return out;
}

async function answerQuestion(customer, sources, question, options = {}) {
  const retrieval = hybridRetrieve(customer, question, { ...options, mode: options.mode || "chat" });
  const selected = relevantSources(sources, question, 12);
  const contextSources = selected.length ? selected : sources.slice(0, 8);
  const fallbackContext = contextSources
    .map((source) => redactForContext(`[${source.id}] ${source.tool}: ${source.title}\n${source.body.slice(0, 3500)}`))
    .join("\n\n---\n\n");
  const context = retrieval.cards.length || retrieval.chunks.length ? redactForContext(retrievalPromptContext(retrieval)) : fallbackContext;
  if (detectProvider(options.provider) === "none") {
    return renderRetrievalAnswer(retrieval);
  }
  return complete({
    provider: options.provider,
    model: options.model,
    system: [
      "You are an FDE copilot. Answer using only provided context.",
      "Every answer must include: direct answer, cited evidence, known conflicts, missing information, recommended FDE action, confidence, freshness.",
      "Cite source IDs and memory card IDs. Be skeptical and practical.",
    ].join(" "),
    messages: [
      {
        role: "user",
        content: `Customer: ${customer}\nQuestion: ${question}\n\nContext:\n${context}`,
      },
    ],
  });
}

function nextActions(sources) {
  const actions = [];
  if (!pickEvidence(sources, ["operator", "shadow", "user"], 1).length) actions.push("- Get an operator walkthrough before trusting champion summary.");
  if (!pickEvidence(sources, ["api", "access", "credential", "sandbox", "test environment"], 1).length) actions.push("- Confirm access, system owners, and test data.");
  if (!pickEvidence(sources, ["eval", "feedback", "ground truth", "acceptable error"], 1).length) actions.push("- Define eval criteria before first real-data run.");
  if (!pickEvidence(sources, ["first slice", "two weeks", "end-to-end", "real data"], 1).length) actions.push("- Pick one narrow end-to-end slice.");
  return actions.length ? actions : ["- Review evidence with operators, then commit the brief."];
}

function copyReadyHandoffBlocks(customer, sources) {
  const risk = pickEvidence(sources, ["risk", "blocked", "blocker", "waiting", "unknown", "access", "credential", "firewall"], 3);
  const product = pickEvidence(sources, ["product gap", "platform should", "missing feature", "feature request", "first-class"], 3);
  const sales = pickEvidence(sources, ["sales assumed", "scope", "contract", "pre-sales", "deal", "timeline"], 3);
  const evals = pickEvidence(sources, ["eval", "ground truth", "feedback", "acceptable", "correct", "review"], 3);
  const lines = ["### Slack Update", ""];
  lines.push(`- ${humanize(customer)} deployment update: ${handoffInline([...risk, ...evals].slice(0, 3)) || "no cited blockers or eval changes surfaced yet."}`);
  lines.push("", "### Customer Questions", "");
  lines.push("- Who owns access, sandbox data, and unblock timeline?");
  lines.push("- Which operator can validate the first real workflow?");
  lines.push("- What metric proves the deployment is working?");
  lines.push("", "### Product Issue Draft", "");
  if (product.length) {
    for (const item of product) lines.push(`- Problem: ${item.text} Evidence: [${item.id}${item.url ? ` ${item.url}` : ""}]`);
  } else {
    lines.push("- No cited product-gap draft yet.");
  }
  lines.push("", "### Sales Scoping Questions", "");
  if (sales.length) {
    for (const item of sales) lines.push(`- Did sales validate this before scope hardened: ${item.text} [${item.id}${item.url ? ` ${item.url}` : ""}]`);
  } else {
    lines.push("- Did sales validate access, operator workflow, eval criteria, and integration ownership before commitment?");
  }
  lines.push("", "### Internal Risk Summary", "");
  if (risk.length) for (const item of risk) lines.push(`- ${item.text} [${item.id}${item.url ? ` ${item.url}` : ""}]`);
  else lines.push("- No cited deployment risks surfaced.");
  return lines;
}

function handoffInline(items) {
  return items
    .map((item) => `${item.text} [${item.id}${item.url ? ` ${item.url}` : ""}]`)
    .join(" | ");
}

module.exports = {
  answerQuestion,
  writeBrief,
  writeGaps,
  writePatterns,
};
