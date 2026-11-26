'use strict';

const ISSUE_GROUPS = [
  'uxIssues', 'uiIssues', 'a11yIssues', 'visualIssues', 'responsiveIssues',
  'trustIssues', 'vulnerabilityIssues', 'performanceIssues', 'performanceFindings',
];

const EVIDENCE_RANK = { measured: 2, selector: 1, judgement: 0 };
const SEVERITY_ORDER = { critical: 0, major: 1, minor: 2, suggestion: 3, info: 4 };

/**
 * Flatten an audit report into findings, then collapse repeats.
 *
 * One element with one problem is ONE defect, however many viewports and check
 * layers flagged it. Without the collapse, a single contrast failure on the nav CTA
 * returns five criticals (desktop/tablet/mobile x ui/a11y) and reads as five bugs.
 *
 * Key is selector + severity. Findings with no selector key on their
 * device-stripped id, so a judgement repeated per viewport also collapses.
 */
function collect(report) {
  const raw = [];
  for (const g of ISSUE_GROUPS) {
    const arr = report?.[g];
    if (!Array.isArray(arr)) continue;
    for (const i of arr) {
      const hasSelector = Boolean(i.selector || (Array.isArray(i.selectors) && i.selectors.length));
      const measured = i.measured !== null && i.measured !== undefined && i.measured !== '';
      raw.push({
        id: i.id ?? null,
        title: i.title ?? '',
        severity: i.severity ?? 'info',
        selector: i.selector ?? (Array.isArray(i.selectors) ? i.selectors[0] : null),
        measured: measured ? i.measured : null,
        evidence: hasSelector && measured ? 'measured' : hasSelector ? 'selector' : 'judgement',
        fix: i.fix?.text ?? i.recommendation ?? null,
        group: g,
      });
    }
  }

  const merged = new Map();
  for (const f of raw) {
    const key = f.selector
      ? `sel:${f.selector}|${f.severity}`
      : `id:${String(f.id || f.title || '').replace(/^(desktop|tablet|mobile)-/, '')}|${f.severity}`;
    const seen = merged.get(key);
    if (!seen) {
      merged.set(key, { ...f, occurrences: 1 });
      continue;
    }
    seen.occurrences += 1;
    if (EVIDENCE_RANK[f.evidence] > EVIDENCE_RANK[seen.evidence]) {
      seen.evidence = f.evidence;
      if (f.measured) seen.measured = f.measured;
    }
    if (!seen.fix && f.fix) seen.fix = f.fix;
  }

  return {
    findings: [...merged.values()].sort(
      (a, b) => (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9)
    ),
    rawTotal: raw.length,
  };
}

module.exports = { collect, ISSUE_GROUPS };
