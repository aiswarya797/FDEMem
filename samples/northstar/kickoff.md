# Northstar Logistics kickoff notes

Customer: Northstar Logistics

Outcome: reduce sales order exception handling from two days to under thirty minutes for routine orders. Done means operators route at least 80 percent of inbound order emails through the assistant for one full week.

Sponsor: VP Operations. Champion: Head of Customer Ops. Operators: Mira and Jonah on the order desk. IT partner: BluePeak Systems manages Business Central and firewall changes.

Current process: inbound sales order arrives by email. Operator downloads PDF or Excel attachment, checks customer account, checks inventory in Business Central, confirms pricing tier, creates sales order, then messages warehouse if inventory is short.

Hidden workaround: operators keep a spreadsheet called customer_overrides.xlsx because Business Central pricing tiers are stale for several large customers.

Question: who owns customer_overrides.xlsx and how often does it change?

First slice: process one order type end-to-end for top ten customers using real data, with a human approving before the order is created.

Eval: correct customer match, correct item match, correct pricing tier, correct inventory warning. Acceptable error rate for pilot is under 5 percent, with every rejected output tagged by reason.
