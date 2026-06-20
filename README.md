# fieldmemo

Local-first vertical deployment memory for Forward Deployed Engineers.

`fieldmemo` connects to the tools around a customer deployment, pulls scattered context into a local repo, and turns field traces into approved, cited memory cards:

- integration blockers
- deployment risks
- operator workarounds
- product gaps
- reusable patterns
- eval criteria
- sales scoping signals

Not another knowledge base. A shared memory layer for what each deployment teaches the next one.

Core idea:

```txt
deployment traces
-> memory candidates
-> FDE review
-> approved memory cards
-> cross-customer patterns
-> preflight, product digest, sales risks, briefs
```

## Install

From this repo:

```bash
npm install -g .
fieldmemo --help
```

When published:

```bash
npm install -g fieldmemo
```

Requires Node.js 18+.

## Five-minute demo

```bash
fieldmemo demo
fieldmemo serve --customer northstar-logistics
```

Open the printed localhost URL and ask:

```txt
What is missing before kickoff?
What are the integration risks?
What should product learn from this customer?
What is the first end-to-end slice?
```

No LLM key? Chat still shows retrieval-only context. For synthesis, set one:

```bash
export OPENAI_API_KEY=...
# or
export ANTHROPIC_API_KEY=...
# or local Ollama
export OLLAMA_HOST=http://localhost:11434
```

## Real workflow

```bash
fieldmemo init
fieldmemo onboard acme
fieldmemo sync acme
fieldmemo patterns acme
fieldmemo brief acme
```

`onboard` is the main command. It configures available connectors, syncs traces, extracts memory candidates, and opens the approval flow when running in a terminal.

For a fast local trial with files:

```bash
fieldmemo onboard acme --path ./exports/acme --approve-all
fieldmemo patterns acme
fieldmemo brief acme
```

For live tools:

```bash
export NOTION_API_KEY=...
export LINEAR_API_KEY=...
export GITHUB_TOKEN=...
export SLACK_BOT_TOKEN=...

fieldmemo onboard acme --slack-channel C123 --notion --linear-team ENG --github-repo org/repo
```

Outputs stay local:

```txt
.fieldmemo/              local config and source index
sources/{customer}/      normalized source traces
memory/candidates/       proposed field memories awaiting review
memory/cards/            approved memory cards as JSON + Markdown
memory/clusters/         recurring cross-customer pattern clusters
memory/preflight/        before-deployment risk briefs
memory/product-digest.md product-gap and product-learning evidence
memory/sales-risks.md    sales scoping risks and questions
briefs/{customer}.md     deployment discovery brief
```

## Memory workflow

FDE-facing commands stay small:

```txt
onboard   set up a customer and build first memory
sync      refresh traces and extract new candidates
patterns  show reusable cross-customer lessons
brief     generate a customer deployment brief
```

Internally, `onboard` and `sync` run the lower-level pipeline:

```txt
connectors
-> source traces
-> memory candidates
-> FDE approval
-> memory cards
-> pattern clusters
```

The advanced commands still exist for debugging and automation: `connect`, `extract`, `review`, `preflight`, `product-digest`, `sales-risks`, `gaps`, `chat`, and `serve`.

## How this differs from generic memory

Generic memory stores context and retrieves relevant chunks.

Fieldmemo stores approved field lessons:

```txt
SourceTrace
-> Evidence
-> MemoryCandidate
-> MemoryCard
-> PatternCluster
-> WorkflowOutput
```

The graph uses FDE-specific objects and edges: deployment, customer, system, integration, stakeholder, blocker, product gap, workaround, eval criterion, `evidence_for`, `blocks`, `owned_by`, `applies_when`, `repeated_in`, and `converted_to_product_gap`.

## Connectors

Connectors are easiest through `onboard`. Tokens stay in environment variables; Fieldmemo stores only env var names and customer/source config.

### Folder/local exports

Use this for customer docs, copied Slack snippets, call transcripts, Postman collections, CSVs, exported tickets, or anything you can put in a folder.

```bash
fieldmemo onboard acme --path ./exports/acme --tags kickoff,erp
```

Supported local inputs:

- Markdown
- text/log files
- JSON/JSONL
- CSV
- Postman collection JSON
- Slack export-style JSON files

### Slack

```bash
export SLACK_BOT_TOKEN=xoxb-...
fieldmemo onboard acme --slack-channel C123456
```

The Slack token needs access to the channel history.

### Linear

```bash
export LINEAR_API_KEY=lin_api_...
fieldmemo onboard acme --linear-team ENG
```

If you omit `--linear-team`, Fieldmemo searches recent Linear issues for the customer name.

### Notion

```bash
export NOTION_API_KEY=secret_...
fieldmemo onboard acme --notion
```

Share the relevant Notion pages with your integration first.

### GitHub

```bash
export GITHUB_TOKEN=ghp_...
fieldmemo onboard acme --github-repo org/repo
```

If you omit `--github-repo`, Fieldmemo searches accessible GitHub issues/PRs for the customer name.

GitHub token is optional for public repos, recommended for private repos/rate limits.

## Chat

Terminal chat:

```bash
fieldmemo chat --customer acme
```

Browser chat:

```bash
fieldmemo serve --customer acme --port 4738
```

This is not generic "chat with docs." The system prompt is FDE-specific: operator context, integration risk, first slice, evals, scope, reusable patterns, and product gaps.

## Brief

```bash
fieldmemo brief --customer acme --llm
```

Brief sections:

- outcome and done definition
- sponsor, champion, operator, IT partner map
- real workflow and hidden workarounds
- systems, data, and access checklist
- integration risks
- first end-to-end slice
- eval criteria and feedback loop
- reusable patterns found
- product-gap candidates
- open questions
- next FDE actions

Without `--llm`, `fieldmemo` generates a deterministic evidence brief. With `--llm`, it synthesizes a cleaner brief and cites source IDs.

## Privacy model

- Secrets are read from environment variables, not stored by value.
- `.fieldmemo/connections.json` stores connector config and env var names.
- Sources and generated artifacts stay on your machine.
- LLM calls only happen when you use chat, serve, or `brief --llm`.
- You choose OpenAI, Anthropic, Ollama, or retrieval-only mode.

## What this is not

- Not a management dashboard.
- Not a replacement for talking to operators.
- Not a "single source of truth."
- Not trying to automate away FDE judgment.
- Not generic agent memory.

It is a deployment learning system with human approval.

## Roadmap

- Slack thread replies and user-name hydration
- Jira connector
- Google Drive/Docs connector
- Teams export/import path
- richer Linear filters by project/customer label
- LLM-assisted memory extraction
- richer graph clustering across customers
- eval-set generator from operator feedback
- MCP server for agent access
- hosted/team version with permissions and SSO

## License

Apache-2.0.
