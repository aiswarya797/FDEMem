const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { main } = require("../lib/cli");

async function run() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fieldmemo-"));
  const old = process.cwd();
  try {
    process.chdir(tmp);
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
    await main(["sync", "Acme Finance"]);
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
  } finally {
    process.chdir(old);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
