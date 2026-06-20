# Integration notes

Business Central is on-premise. BluePeak Systems says API access exists but only from whitelisted IPs. Firewall request ETA is one week.

Risk: sales assumed cloud Business Central. Delivery discovered on-premise instance after kickoff.

Risk: custom trigger fires when a sales order moves to "released". Nobody knows all downstream side effects yet.

Need test environment credentials. BluePeak controls sandbox refresh.

Undocumented behavior: posting a sales order with missing cost center succeeds but later fails during warehouse allocation.

Reusable pattern: for on-prem ERP integrations, verify API access, sandbox ownership, firewall owner, and downstream trigger behavior before scoping timeline.
