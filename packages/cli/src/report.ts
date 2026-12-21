import type { FindingInput } from '@vouch/types';
import type { GateResult } from '@vouch/core/engine';

const ICON = { pass: 'PASS', fail: 'FAIL', warn: 'WARN' } as const;

export function renderText(findings: readonly FindingInput[], gate?: GateResult): string {
  const lines: string[] = [];
  if (gate) {
    lines.push(`Maintainer gate: ${gate.passedCount}/${gate.items.length} checks passed`);
    for (const item of gate.items) {
      lines.push(`  [${ICON[item.status]}] ${item.label} - ${item.detail}`);
    }
    lines.push('');
  }
  if (findings.length === 0) {
    lines.push('No findings.');
    return lines.join('\n');
  }
  lines.push(`${findings.length} finding${findings.length === 1 ? '' : 's'}:`);
  for (const f of findings) {
    const rule = f.ruleId ?? f.type;
    lines.push(`  ${f.severity.toUpperCase().padEnd(8)} ${rule.padEnd(26)} ${f.filePath}:${f.lineStart}  (confidence ${f.confidence.toFixed(2)})`);
    lines.push(`           ${f.title}`);
    const upgrade = f.ruleId === 'vuln.osv' ? /Upgrade to \S+ or later/.exec(f.description)?.[0] : undefined;
    if (upgrade) {
      lines.push(`           ${upgrade}`);
    }
  }
  return lines.join('\n');
}

const RANK: Record<string, number> = { info: 0, low: 1, medium: 2, high: 3, critical: 4 };

export function severityAtLeast(severity: string, threshold: string): boolean {
  return (RANK[severity.toLowerCase()] ?? 0) >= (RANK[threshold.toLowerCase()] ?? 99);
}
