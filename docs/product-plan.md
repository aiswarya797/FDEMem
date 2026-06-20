# FDEHub-Informed OSS MVP Plan

## Summary

Build `fieldmemo`: a local-first CLI that turns messy deployment notes into deployment discovery briefs, reusable pattern cards, and product-gap evidence.

The wedge is not a static playbook generator. The first artifact helps an FDE on the current deployment: what outcome is being pursued, who actually knows the workflow, what systems block the build, what first slice can run on real data, and how success will be evaluated.

## FDEHub Lessons Baked In

- The real bottleneck is the context around the model: undocumented systems, operator knowledge, and access paths.
- The champion is often not the person to build with. Operator evidence must be separated from sponsor/champion summary.
- Scope hardens before delivery. FDE thinking needs to enter early enough to prevent vague contracts.
- A narrow end-to-end first slice beats a wide demo because real usage surfaces edge cases.
- Evals and feedback loops must be defined before real-data runs.
- FDE teams only scale if they reduce repeated work and feed recurring field signals back into product.

## MVP

- `fieldmemo init`
- `fieldmemo add ./notes --customer acme --tags erp,sso`
- `fieldmemo brief --customer acme`
- `fieldmemo patterns`
- `fieldmemo gaps`

Markdown remains the canonical output:

- `briefs/{customer}.md`
- `memory/patterns/index.md`
- `memory/patterns/{pattern}.md`
- `memory/gaps.md`

## Open Source Boundary

Open source forever:

- CLI
- local file ingestion
- Markdown schemas
- brief generation heuristics
- pattern and product-gap extraction
- sample data

Paid later:

- hosted sync
- OAuth connectors
- team permissions
- org-wide search and analytics
- SSO and audit logs
