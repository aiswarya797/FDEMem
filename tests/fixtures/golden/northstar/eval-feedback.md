# Eval feedback

Ground truth set: 40 historical order emails sampled across top customers and edge cases.

Eval: correct customer match, correct item match, correct pricing tier, correct inventory warning, and rejection reason. Acceptable error rate for pilot is under 5 percent.

First pilot run: 32 of 40 passed. Most failures came from product nicknames and stale pricing tiers.

Product gap: the platform should capture operator correction reasons as eval cases instead of leaving them in spreadsheets.
