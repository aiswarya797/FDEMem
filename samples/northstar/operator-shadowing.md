# Operator shadowing

Mira showed three real order emails. Leadership described the process as "create sales order from email", but the operator reality is messier.

Operators often edit the delivery date after creating the order because the ERP default uses requested date, not earliest feasible ship date.

Manual check: if the customer is tagged "priority freight", operator calls warehouse before confirming, even when inventory looks available.

Edge case: one customer sends product nicknames instead of SKU codes. Jonah keeps a personal lookup sheet for those nicknames.

Approval: orders over 50k need Samantha to approve margin. If Samantha is out, Rahul approves, but this is not documented.

Product gap: the platform should have a reusable way to capture operator correction reasons and turn them into eval cases.
