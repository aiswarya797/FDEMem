# Pilot eval feedback

Ground truth set: 40 historical order emails from the last quarter, sampled across top customers and edge cases.

Feedback loop: operators review each proposed order in a simple CSV with columns correct_customer, correct_sku, correct_price, correct_inventory_warning, rejection_reason.

First pilot run: 32 of 40 passed. Most failures came from product nicknames and stale pricing tiers.

Guardrail: assistant must not create the order directly until two consecutive days stay above 95 percent operator acceptance.

Product gap candidate: pricing override data should become a first-class integration primitive, not a one-off spreadsheet parser for Northstar.
