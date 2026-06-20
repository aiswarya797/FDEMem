# Northstar Logistics Deployment Brief

Generated: 2026-06-20T04:31:08.990Z

This brief is generated from local deployment context. Treat it as a working draft for FDE review, not truth.

## Source Map
- [S8faf0619] local: operator-shadowing.md samples/northstar/operator-shadowing.md
- [Sabe4e1e7] local: eval-feedback.md samples/northstar/eval-feedback.md
- [Scbc4d288] local: kickoff.md samples/northstar/kickoff.md
- [Sf27e66d6] local: integration-notes.md samples/northstar/integration-notes.md

## Outcome And Done Definition
- Outcome: reduce sales order exception handling from two days to under thirty minutes for routine orders. Done means operators route at least 80 percent of inbound order emails through the assistant for one full week. [Scbc4d288 samples/northstar/kickoff.md]
- First pilot run: 32 of 40 passed. Most failures came from product nicknames and stale pricing tiers. [Sabe4e1e7 samples/northstar/eval-feedback.md]
- Eval: correct customer match, correct item match, correct pricing tier, correct inventory warning. Acceptable error rate for pilot is under 5 percent, with every rejected output tagged by reason. [Scbc4d288 samples/northstar/kickoff.md]

## Stakeholder Map
- Sponsor: VP Operations. Champion: Head of Customer Ops. Operators: Mira and Jonah on the order desk. IT partner: BluePeak Systems manages Business Central and firewall changes. [Scbc4d288 samples/northstar/kickoff.md]
- Mira showed three real order emails. Leadership described the process as "create sales order from email", but the operator reality is messier. [S8faf0619 samples/northstar/operator-shadowing.md]
- Manual check: if the customer is tagged "priority freight", operator calls warehouse before confirming, even when inventory looks available. [S8faf0619 samples/northstar/operator-shadowing.md]
- Product gap: the platform should have a reusable way to capture operator correction reasons and turn them into eval cases. [S8faf0619 samples/northstar/operator-shadowing.md]
- Guardrail: assistant must not create the order directly until two consecutive days stay above 95 percent operator acceptance. [Sabe4e1e7 samples/northstar/eval-feedback.md]
- Current process: inbound sales order arrives by email. Operator downloads PDF or Excel attachment, checks customer account, checks inventory in Business Central, confirms pricing tier, creates sales order, then messages warehouse if inve... [Scbc4d288 samples/northstar/kickoff.md]

## Real Workflow And Hidden Workarounds
- Mira showed three real order emails. Leadership described the process as "create sales order from email", but the operator reality is messier. [S8faf0619 samples/northstar/operator-shadowing.md]
- Manual check: if the customer is tagged "priority freight", operator calls warehouse before confirming, even when inventory looks available. [S8faf0619 samples/northstar/operator-shadowing.md]
- Edge case: one customer sends product nicknames instead of SKU codes. Jonah keeps a personal lookup sheet for those nicknames. [S8faf0619 samples/northstar/operator-shadowing.md]
- Ground truth set: 40 historical order emails from the last quarter, sampled across top customers and edge cases. [Sabe4e1e7 samples/northstar/eval-feedback.md]
- Current process: inbound sales order arrives by email. Operator downloads PDF or Excel attachment, checks customer account, checks inventory in Business Central, confirms pricing tier, creates sales order, then messages warehouse if inve... [Scbc4d288 samples/northstar/kickoff.md]
- Hidden workaround: operators keep a spreadsheet called customer_overrides.xlsx because Business Central pricing tiers are stale for several large customers. [Scbc4d288 samples/northstar/kickoff.md]

## Systems Data And Access Checklist
- Reusable pattern: for on-prem ERP integrations, verify API access, sandbox ownership, firewall owner, and downstream trigger behavior before scoping timeline. [Sf27e66d6 samples/northstar/integration-notes.md]
- Business Central is on-premise. BluePeak Systems says API access exists but only from whitelisted IPs. Firewall request ETA is one week. [Sf27e66d6 samples/northstar/integration-notes.md]
- Sponsor: VP Operations. Champion: Head of Customer Ops. Operators: Mira and Jonah on the order desk. IT partner: BluePeak Systems manages Business Central and firewall changes. [Scbc4d288 samples/northstar/kickoff.md]
- Need test environment credentials. BluePeak controls sandbox refresh. [Sf27e66d6 samples/northstar/integration-notes.md]
- Current process: inbound sales order arrives by email. Operator downloads PDF or Excel attachment, checks customer account, checks inventory in Business Central, confirms pricing tier, creates sales order, then messages warehouse if inve... [Scbc4d288 samples/northstar/kickoff.md]
- Hidden workaround: operators keep a spreadsheet called customer_overrides.xlsx because Business Central pricing tiers are stale for several large customers. [Scbc4d288 samples/northstar/kickoff.md]

## Integration Risks
- Risk: custom trigger fires when a sales order moves to "released". Nobody knows all downstream side effects yet. [Sf27e66d6 samples/northstar/integration-notes.md]
- Sponsor: VP Operations. Champion: Head of Customer Ops. Operators: Mira and Jonah on the order desk. IT partner: BluePeak Systems manages Business Central and firewall changes. [Scbc4d288 samples/northstar/kickoff.md]
- Risk: sales assumed cloud Business Central. Delivery discovered on-premise instance after kickoff. [Sf27e66d6 samples/northstar/integration-notes.md]
- Undocumented behavior: posting a sales order with missing cost center succeeds but later fails during warehouse allocation. [Sf27e66d6 samples/northstar/integration-notes.md]

## First End-To-End Slice
- First slice: process one order type end-to-end for top ten customers using real data, with a human approving before the order is created. [Scbc4d288 samples/northstar/kickoff.md]
- Business Central is on-premise. BluePeak Systems says API access exists but only from whitelisted IPs. Firewall request ETA is one week. [Sf27e66d6 samples/northstar/integration-notes.md]
- First pilot run: 32 of 40 passed. Most failures came from product nicknames and stale pricing tiers. [Sabe4e1e7 samples/northstar/eval-feedback.md]
- Eval: correct customer match, correct item match, correct pricing tier, correct inventory warning. Acceptable error rate for pilot is under 5 percent, with every rejected output tagged by reason. [Scbc4d288 samples/northstar/kickoff.md]

## Eval Criteria And Feedback Loop
- Eval: correct customer match, correct item match, correct pricing tier, correct inventory warning. Acceptable error rate for pilot is under 5 percent, with every rejected output tagged by reason. [Scbc4d288 samples/northstar/kickoff.md]
- Ground truth set: 40 historical order emails from the last quarter, sampled across top customers and edge cases. [Sabe4e1e7 samples/northstar/eval-feedback.md]
- Feedback loop: operators review each proposed order in a simple CSV with columns correct_customer, correct_sku, correct_price, correct_inventory_warning, rejection_reason. [Sabe4e1e7 samples/northstar/eval-feedback.md]
- Product gap: the platform should have a reusable way to capture operator correction reasons and turn them into eval cases. [S8faf0619 samples/northstar/operator-shadowing.md]
- Guardrail: assistant must not create the order directly until two consecutive days stay above 95 percent operator acceptance. [Sabe4e1e7 samples/northstar/eval-feedback.md]

## Reusable Patterns Found
- Reusable pattern: for on-prem ERP integrations, verify API access, sandbox ownership, firewall owner, and downstream trigger behavior before scoping timeline. [Sf27e66d6 samples/northstar/integration-notes.md]
- Product gap: the platform should have a reusable way to capture operator correction reasons and turn them into eval cases. [S8faf0619 samples/northstar/operator-shadowing.md]
- Product gap candidate: pricing override data should become a first-class integration primitive, not a one-off spreadsheet parser for Northstar. [Sabe4e1e7 samples/northstar/eval-feedback.md]

## Product-Gap Candidates
- Product gap: the platform should have a reusable way to capture operator correction reasons and turn them into eval cases. [S8faf0619 samples/northstar/operator-shadowing.md]
- Product gap candidate: pricing override data should become a first-class integration primitive, not a one-off spreadsheet parser for Northstar. [Sabe4e1e7 samples/northstar/eval-feedback.md]

## Next FDE Actions
- Review evidence with operators, then commit the brief.
