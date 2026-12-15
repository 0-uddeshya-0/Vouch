import type { FindingInput } from '@vouch/types';

const LEVEL: Record<string, 'error' | 'warning' | 'note'> = {
  critical: 'error',
  high: 'error',
  medium: 'warning',
  low: 'note',
  info: 'note',
};

/** SARIF 2.1.0, the format GitHub code scanning, Azure DevOps and GitLab all ingest. */
export function toSarif(findings: readonly FindingInput[], toolVersion: string): object {
  const ruleIds = [...new Set(findings.map((f) => f.ruleId ?? `vouch.${f.type}`))].sort();
  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'Vouch',
            version: toolVersion,
            informationUri: 'https://github.com/0-uddeshya-0/Vouch',
            rules: ruleIds.map((id) => ({ id, name: id, shortDescription: { text: id } })),
          },
        },
        results: findings.map((f) => ({
          ruleId: f.ruleId ?? `vouch.${f.type}`,
          level: LEVEL[f.severity.toLowerCase()] ?? 'warning',
          message: { text: `${f.title}. ${f.description}` },
          locations: [
            {
              physicalLocation: {
                artifactLocation: { uri: f.filePath },
                region: { startLine: Math.max(1, f.lineStart), endLine: Math.max(1, f.lineEnd) },
              },
            },
          ],
          properties: { confidence: f.confidence, type: f.type },
        })),
      },
    ],
  };
}
