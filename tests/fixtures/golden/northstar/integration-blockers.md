# Integration blockers

Business Central is on-premise. BluePeak says API access exists but only from whitelisted IPs. Firewall request ETA is one week.

Need test environment credentials. BluePeak controls sandbox refresh.

Risk: custom trigger fires when a sales order moves to released. Nobody knows all downstream side effects yet.

Reusable pattern: for on-prem ERP integrations, verify API access, sandbox ownership, firewall owner, and downstream trigger behavior before scoping timeline.
