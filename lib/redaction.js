const REDACTION_PATTERNS = [
  { label: "email", pattern: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, replacement: "[redacted-email]" },
  { label: "phone", pattern: /\b(?:\+?1[-.\s]?)?(?:\(?\d{3}\)?[-.\s]?)\d{3}[-.\s]?\d{4}\b/g, replacement: "[redacted-phone]" },
  { label: "api_key", pattern: /\b(?:api[_-]?key|token|secret|password)\s*[:=]\s*['"]?[^'"\s]+/gi, replacement: "[redacted-secret]" },
  { label: "bearer_token", pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}\b/g, replacement: "Bearer [redacted-secret]" },
  { label: "credit_card", pattern: /\b(?:\d[ -]*?){13,19}\b/g, replacement: "[redacted-card]" },
];

function redactText(value) {
  let text = String(value || "");
  const findings = [];
  for (const rule of REDACTION_PATTERNS) {
    let count = 0;
    text = text.replace(rule.pattern, () => {
      count += 1;
      return rule.replacement;
    });
    if (count) findings.push({ type: rule.label, count });
  }
  return {
    text,
    findings,
    redacted: findings.length > 0,
  };
}

function redactSourceItem(item) {
  const result = redactText(item.text || item.rawText || "");
  return {
    ...item,
    text: result.text,
    rawText: result.text,
    redactionStatus: result.redacted ? "redacted" : item.redactionStatus || "none",
    metadata: {
      ...(item.metadata || {}),
      redactions: mergeRedactions(item.metadata?.redactions, result.findings),
    },
  };
}

function redactForContext(value) {
  return redactText(value).text;
}

function mergeRedactions(existing, findings) {
  const out = new Map();
  for (const item of [...(Array.isArray(existing) ? existing : []), ...(findings || [])]) {
    const current = out.get(item.type) || 0;
    out.set(item.type, current + Number(item.count || 0));
  }
  return Array.from(out.entries()).map(([type, count]) => ({ type, count }));
}

module.exports = {
  redactForContext,
  redactSourceItem,
  redactText,
};
