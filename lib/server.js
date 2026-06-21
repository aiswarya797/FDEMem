const http = require("http");
const fs = require("fs");
const { answerQuestion } = require("./synthesis");
const {
  approveCandidate,
  artifactCandidates,
  loadCandidates,
  loadCards,
  markLocalOnlyCandidate,
  rejectCandidate,
  writeChangesDigest,
  writePreflight,
} = require("./memory");
const { humanize, truncate } = require("./util");

function startServer({ customer, sources, port = 4738, provider, model }) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    if (req.method === "GET" && url.pathname === "/") {
      send(res, 200, "text/html", html(customer, notebookState(customer)));
      return;
    }
    if (req.method === "POST" && url.pathname === "/review") {
      try {
        const body = formBody(await readBody(req));
        handleReviewAction(body);
        send(res, 303, "text/plain", "see other", { Location: "/" });
      } catch (error) {
        send(res, 500, "text/plain", error.message);
      }
      return;
    }
    if (req.method === "POST" && url.pathname === "/chat") {
      try {
        const body = JSON.parse(await readBody(req));
        const answer = await answerQuestion(customer, sources, body.question || "", { provider, model });
        send(res, 200, "application/json", JSON.stringify({ answer }));
      } catch (error) {
        send(res, 500, "application/json", JSON.stringify({ error: error.message }));
      }
      return;
    }
    send(res, 404, "text/plain", "not found");
  });
  server.listen(port, () => {
    const address = server.address();
    console.log(`fieldmemo notebook: http://localhost:${address && typeof address === "object" ? address.port : port}`);
  });
  return server;
}

function notebookState(customer) {
  const profile = { customer };
  const preflightPath = writePreflight(profile);
  const changesPath = writeChangesDigest(profile);
  const pending = loadCandidates({ customer, status: "candidate" });
  const candidates = artifactCandidates("preflight", pending, profile);
  const cards = loadCards({ customer, status: "approved" });
  const combined = [...cards, ...candidates];
  return {
    preflight: sectionExcerpt(preflightPath, "## Act Before Next Customer Meeting", "## Readiness Scorecard", 3200),
    changes: excerpt(changesPath, 1600),
    topRisks: combined.filter((item) => ["integration_blocker", "deployment_risk", "sales_scoping_signal"].includes(item.type)).slice(0, 6),
    candidates,
    lessons: cards.filter((card) => (card.recurrenceCount || 1) <= 1).slice(0, 8),
    productGaps: combined.filter((item) => item.type === "product_gap").slice(0, 8),
    salesRisks: combined.filter((item) => ["sales_scoping_signal", "integration_blocker", "deployment_risk", "eval_criterion"].includes(item.type)).slice(0, 8),
    questions: questionsFor(combined),
    handoff: sectionExcerpt(preflightPath, "## Copy-Ready Handoff Blocks", null, 2600),
    counts: {
      pending: candidates.length,
      approved: cards.length,
      blockers: combined.filter((item) => ["integration_blocker", "deployment_risk"].includes(item.type)).length,
      productGaps: combined.filter((item) => item.type === "product_gap").length,
    },
  };
}

function handleReviewAction(body) {
  const id = body.id;
  const action = body.action;
  const candidate = loadCandidates({ status: "candidate" }).find((item) => item.id === id);
  if (!candidate) throw new Error(`candidate not found: ${id}`);
  if (action === "approve") approveCandidate(candidate, { approvedBy: "notebook" });
  else if (action === "reject") rejectCandidate(candidate);
  else if (action === "local_only") markLocalOnlyCandidate(candidate, { reviewedBy: "notebook" });
  else if (action === "edit_approve") approveCandidate(candidate, { claim: String(body.claim || "").trim() || candidate.claim, approvedBy: "notebook" });
  else throw new Error(`unsupported review action: ${action}`);
}

function questionsFor(items) {
  const out = new Set();
  for (const item of items) {
    if (item.type === "integration_blocker") out.add("Who owns access, sandbox data, and unblock timing?");
    else if (item.type === "eval_criterion") out.add("What metric and feedback loop prove this works?");
    else if (item.type === "operator_workaround") out.add(`Which operator can validate this workaround: ${truncate(item.claim, 80)}?`);
    else if (item.type === "sales_scoping_signal") out.add(`Was this validated before commitment: ${truncate(item.claim, 80)}?`);
  }
  if (!out.size) out.add("Who owns access, operator validation, and the first real-data slice?");
  return Array.from(out).slice(0, 8);
}

function excerpt(file, limit) {
  if (!fs.existsSync(file)) return "";
  return fs.readFileSync(file, "utf8").slice(0, limit);
}

function sectionExcerpt(file, startMarker, endMarker, limit) {
  if (!fs.existsSync(file)) return "";
  const text = fs.readFileSync(file, "utf8");
  const start = text.indexOf(startMarker);
  if (start === -1) return text.slice(0, limit);
  const afterStart = start + startMarker.length;
  const end = endMarker ? text.indexOf(endMarker, afterStart) : -1;
  return text.slice(start, end === -1 ? undefined : end).trim().slice(0, limit);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1_000_000) reject(new Error("request too large"));
    });
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}

function send(res, status, type, body, headers = {}) {
  res.writeHead(status, { "Content-Type": type, ...headers });
  res.end(body);
}

function html(customer, state) {
  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>fieldmemo - ${escapeHtml(customer)}</title>
  <style>
    :root { color-scheme: light; --ink: #1f2428; --muted: #5e6670; --line: #d7dce0; --surface: #ffffff; --band: #f4f6f8; --accent: #0f5e5e; --warn: #8a4b0f; --danger: #8d1f1f; }
    * { box-sizing: border-box; }
    body { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; margin: 0; background: var(--band); color: var(--ink); }
    main { max-width: 1180px; margin: 0 auto; padding: 24px 18px 44px; }
    header { display: flex; align-items: baseline; justify-content: space-between; gap: 16px; margin-bottom: 18px; }
    h1 { font-size: 24px; margin: 0; }
    h2 { font-size: 16px; margin: 0 0 10px; }
    h3 { font-size: 14px; margin: 14px 0 8px; }
    .summary { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; margin-bottom: 16px; }
    .metric { background: var(--surface); border: 1px solid var(--line); border-radius: 8px; padding: 10px 12px; }
    .metric strong { display: block; font-size: 20px; line-height: 1.1; }
    .metric span { color: var(--muted); font-size: 12px; }
    .grid { display: grid; grid-template-columns: minmax(0, 1.3fr) minmax(320px, .7fr); gap: 16px; align-items: start; }
    section { background: var(--surface); border: 1px solid var(--line); border-radius: 8px; padding: 14px; margin-bottom: 16px; }
    section.primary { border-top: 4px solid var(--accent); }
    pre { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; color: #263238; font-size: 13px; line-height: 1.45; max-height: 420px; overflow: auto; }
    ul { margin: 0; padding-left: 18px; }
    li { margin: 6px 0; }
    .muted { color: var(--muted); }
    .risk { border-left: 3px solid var(--danger); padding-left: 10px; margin: 10px 0; }
    .risk strong, .candidate strong { display: block; font-size: 13px; margin-bottom: 3px; }
    .meta { color: var(--muted); font-size: 12px; margin: 3px 0 0; }
    .candidate { border-top: 1px solid var(--line); padding: 10px 0; }
    .candidate:first-of-type { border-top: 0; padding-top: 0; }
    .actions { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 8px; }
    input[type="text"] { width: 100%; padding: 9px; border: 1px solid var(--line); border-radius: 6px; margin-top: 8px; }
    button { padding: 8px 10px; border: 1px solid var(--line); border-radius: 6px; background: #fff; color: var(--ink); font-weight: 600; cursor: pointer; }
    button.primary { background: var(--accent); color: #fff; border-color: var(--accent); }
    button.warn { color: var(--warn); }
    #log { border: 1px solid var(--line); min-height: 220px; padding: 12px; white-space: pre-wrap; overflow-wrap: anywhere; background: #fbfcfd; margin-bottom: 10px; }
    #chatForm { display: flex; gap: 8px; }
    #q { flex: 1; padding: 10px; border: 1px solid var(--line); border-radius: 6px; }
    @media (max-width: 860px) { .grid, .summary { grid-template-columns: 1fr; } header { display: block; } }
  </style>
</head>
<body>
  <main>
    <header>
      <h1>${escapeHtml(customer)} deployment notebook</h1>
      <span class="muted">${new Date().toISOString()}</span>
    </header>
    <div class="summary">
      <div class="metric"><strong>${state.counts.pending}</strong><span>pending review</span></div>
      <div class="metric"><strong>${state.counts.blockers}</strong><span>top risks</span></div>
      <div class="metric"><strong>${state.counts.approved}</strong><span>approved lessons</span></div>
      <div class="metric"><strong>${state.counts.productGaps}</strong><span>product gaps</span></div>
    </div>
    <div class="grid">
      <div>
        <section class="primary"><h2>Deployment State</h2><pre>${escapeHtml(state.preflight)}</pre></section>
        <section><h2>Top Risks</h2>${riskHtml(state.topRisks)}</section>
        <section><h2>Changes</h2><pre>${escapeHtml(state.changes)}</pre></section>
        <section><h2>Open Questions</h2>${listHtml(state.questions)}</section>
        <section><h2>Handoff Blocks</h2><pre>${escapeHtml(state.handoff)}</pre></section>
      </div>
      <div>
        <section><h2>Pending Review Candidate Claims</h2>${candidateHtml(state.candidates)}</section>
        <section><h2>Approved Lessons</h2>${itemListHtml(state.lessons)}</section>
        <section><h2>Product Gaps</h2>${itemListHtml(state.productGaps)}</section>
        <section><h2>Sales Risks</h2>${itemListHtml(state.salesRisks)}</section>
      </div>
    </div>
    <section><h2>Chat</h2><div id="log"></div><form id="chatForm"><input id="q" autocomplete="off" placeholder="Ask about missing evidence, risk, or next action"><button class="primary">Ask</button></form></section>
  </main>
  <script>
    const log = document.querySelector('#log');
    const q = document.querySelector('#q');
    document.querySelector('#chatForm').addEventListener('submit', async (event) => {
      event.preventDefault();
      const question = q.value.trim();
      if (!question) return;
      log.textContent += "\\n> " + question + "\\n";
      q.value = "";
      const response = await fetch('/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question }) });
      const data = await response.json();
      log.textContent += (data.answer || data.error || 'No answer') + "\\n";
    });
  </script>
</body>
</html>`;
}

function candidateHtml(candidates) {
  if (!candidates.length) return '<p class="muted">No artifact-relevant pending claims.</p>';
  return candidates
    .map(
      (candidate) => `<div class="candidate">
        <strong>${escapeHtml(humanize(candidate.type))}</strong>
        <p>${escapeHtml(candidate.claim)}</p>
        <p class="meta">${escapeHtml(candidate.severity || "medium")} / ${escapeHtml(String(candidate.confidence || "unknown"))} / ${escapeHtml(candidate.suggestedOwner || candidate.owner || "FDE")} / ${escapeHtml(citation(candidate))}</p>
        ${candidate.nextAction ? `<p class="meta">${escapeHtml(candidate.nextAction)}</p>` : ""}
        <form method="post" action="/review">
          <input type="hidden" name="id" value="${escapeHtml(candidate.id)}">
          <input type="text" name="claim" value="${escapeHtml(candidate.claim)}">
          <div class="actions">
            <button class="primary" name="action" value="approve">Approve</button>
            <button name="action" value="edit_approve">Edit + Approve</button>
            <button name="action" value="local_only">Local Only</button>
            <button class="warn" name="action" value="reject">Reject</button>
          </div>
        </form>
      </div>`
    )
    .join("");
}

function riskHtml(items) {
  if (!items.length) return '<p class="muted">No cited risks surfaced.</p>';
  return items
    .map(
      (item) => `<div class="risk">
        <strong>${escapeHtml(humanize(item.type))}</strong>
        <div>${escapeHtml(item.claim)}</div>
        <p class="meta">${escapeHtml(item.severity || "medium")} / ${escapeHtml(item.owner || item.suggestedOwner || "FDE")} / ${escapeHtml(citation(item))}</p>
      </div>`
    )
    .join("");
}

function itemListHtml(items) {
  if (!items.length) return '<p class="muted">None surfaced.</p>';
  return listHtml(items.map((item) => `${humanize(item.type)}: ${item.claim}`));
}

function listHtml(items) {
  if (!items.length) return '<p class="muted">None surfaced.</p>';
  return `<ul>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`;
}

function formBody(raw) {
  const params = new URLSearchParams(raw);
  return Object.fromEntries(params.entries());
}

function citation(item) {
  const evidence = (item.evidence || [])[0];
  if (!evidence) return "no citation";
  return `[${evidence.sourceTraceId}${evidence.sourceUrl ? ` ${evidence.sourceUrl}` : ""}]`;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
}

module.exports = { startServer };
