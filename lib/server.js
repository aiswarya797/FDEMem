const http = require("http");
const { answerQuestion } = require("./synthesis");

function startServer({ customer, sources, port = 4738, provider, model }) {
  const server = http.createServer(async (req, res) => {
    if (req.method === "GET" && req.url === "/") {
      send(res, 200, "text/html", html(customer));
      return;
    }
    if (req.method === "POST" && req.url === "/chat") {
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
    console.log(`fieldmemo chat: http://localhost:${port}`);
  });
  return server;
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

function send(res, status, type, body) {
  res.writeHead(status, { "Content-Type": type });
  res.end(body);
}

function html(customer) {
  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>fieldmemo - ${escapeHtml(customer)}</title>
  <style>
    body { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; margin: 0; background: #f7f7f2; color: #202020; }
    main { max-width: 920px; margin: 0 auto; padding: 32px 18px; }
    h1 { font-size: 24px; margin: 0 0 6px; }
    p { color: #575757; }
    #log { border: 1px solid #d8d8d2; background: #fff; min-height: 420px; padding: 16px; white-space: pre-wrap; overflow-wrap: anywhere; }
    form { display: flex; gap: 8px; margin-top: 12px; }
    input { flex: 1; padding: 12px; font-size: 15px; border: 1px solid #c8c8c0; border-radius: 6px; }
    button { padding: 12px 16px; border: 0; border-radius: 6px; background: #111; color: #fff; font-weight: 600; }
  </style>
</head>
<body>
  <main>
    <h1>${escapeHtml(customer)} fieldmemo</h1>
    <p>Ask about operator context, integration risk, first slice, evals, and product gaps.</p>
    <div id="log"></div>
    <form id="form">
      <input id="q" autocomplete="off" placeholder="What is missing before kickoff?">
      <button>Ask</button>
    </form>
  </main>
  <script>
    const log = document.querySelector('#log');
    const q = document.querySelector('#q');
    document.querySelector('#form').addEventListener('submit', async (event) => {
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

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
}

module.exports = { startServer };
