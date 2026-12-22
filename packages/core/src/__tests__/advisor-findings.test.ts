import { analyzePullRequest } from '../engine/analyze-pull-request';
import { evaluateMaintainerGate } from '../gate/maintainer-gate';
import { buildCheckRunPresentation } from '../github/comment-formatter';
import { applyDecisions, parseDecisions } from '../config/decisions';
import { DEFAULT_REPO_CONFIG } from '../config/repo-config';
import { scanForSecrets } from '../security/secrets';
import type { RegistryClient } from '../parsers/registry-client';

const registry = (known: string[], verified = true) => {
  const lookup = async (name: string) => ({ name, exists: known.includes(name), verified: verified || known.includes(name) });
  return { getNpmPackage: lookup, getPypiPackage: lookup } as unknown as RegistryClient;
};
const added = (...lines: string[]) => `@@ -0,0 +1,${lines.length} @@\n${lines.map((l) => `+${l}`).join('\n')}`;
const run = (files: Parameters<typeof analyzePullRequest>[0]['files'], extra: Partial<Parameters<typeof analyzePullRequest>[0]> = {}) =>
  analyzePullRequest({ files, registry: registry(['requests', 'tomli', 'real']), osv: false, ...extra });
const file = (filename: string, patch: string, more = {}) => ({ filename, status: 'modified', patch, ...more });

describe('requirements.txt parsing', () => {
  it('reads names before ~=, markers and comments, and skips URLs', async () => {
    const r = await run([
      file('requirements.txt', added('requests~=2.32.4', 'tomli;python_version<"3.11"', 'git+https://github.com/a/b.git', 'real  # note', './local')),
    ]);
    expect(r.findings.filter((f) => f.type === 'hallucination')).toEqual([]);
  });

  it('honours ignoreDependencies', async () => {
    const r = await run([file('requirements.txt', added('private-thing==1.0'))], {
      config: { ...DEFAULT_REPO_CONFIG, ignoreDependencies: ['private-thing'] },
    });
    expect(r.findings.filter((f) => f.type === 'hallucination')).toEqual([]);
  });
});

describe('package.json parsed at both versions', () => {
  const base = JSON.stringify({ dependencies: { real: '1.0.0' } }, null, 2);
  const head = `{\n  "config": { "mongodbVersion": "7.0.14" },\n  "dependencies": {\n    "real": "1.0.0", "fake-one": "", "alias": "npm:fake-two@^1.0.0"\n  }\n}`;

  it('finds every added dependency and ignores other version-like settings', async () => {
    const r = await run([file('package.json', '@@ -1 +1 @@\n+x', { content: head, baseContent: base })]);
    const missing = r.findings.filter((f) => f.type === 'hallucination');
    expect(missing.map((f) => f.codeSnippet).sort()).toEqual(['fake-one', 'fake-two']);
    expect(missing[0].lineStart).toBe(4);
  });
});

describe('what could not be checked', () => {
  it('reads a file whose diff was withheld', async () => {
    const r = await run([
      file('big.js', '', { omitted: true, baseContent: "const a = 1;\n", content: "const a = 1;\nimport x from 'not-real';\n" }),
    ]);
    expect(r.findings.map((f) => f.lineStart)).toContain(2);
    expect(r.unchecked).toEqual([]);
  });

  it('never reports success when a file or lookup was not checked', async () => {
    const r = await run([file('big.js', '', { omitted: true }), file('a.js', added("import x from 'unsure';"))], {
      registry: registry([], false),
    });
    expect(r.unchecked).toHaveLength(2);
    const gate = evaluateMaintainerGate({
      files: [], prTitle: '', prBody: '', authorAssociation: 'NONE', findings: r.findings,
      config: DEFAULT_REPO_CONFIG, unchecked: r.unchecked,
    });
    expect(gate.items.find((i) => i.id === 'real-packages')?.status).toBe('warn');
    expect(buildCheckRunPresentation([], { model: 'm', analysisId: 'a', unchecked: r.unchecked }).conclusion).toBe('neutral');
  });

  it('reports a failed OSV lookup', async () => {
    const r = await run([file('requirements.txt', added('real==1.0.0'))], {
      osv: true,
      fetchImpl: (async () => new Response('', { status: 500 })) as typeof fetch,
    });
    expect(r.unchecked.join()).toContain('OSV');
  });
});

describe('vulnerable ranges', () => {
  const osv = (async (url: string) =>
    new Response(
      JSON.stringify(url.includes('querybatch') ? { results: [{ vulns: [{ id: 'GHSA-x' }] }] } : { id: 'GHSA-x', database_specific: { severity: 'HIGH' } })
    )) as unknown as typeof fetch;

  it.each([
    ['real==3.2', 'high'],
    ['real>=1.0.0', 'medium'],
  ])('%s is %s', async (line, severity) => {
    const r = await run([file('requirements.txt', added(line))], { osv: true, fetchImpl: osv });
    expect(r.findings.find((f) => f.ruleId === 'vuln.osv')?.severity).toBe(severity);
  });
});

describe('secrets', () => {
  const key = 'AKIA' + 'Z7Q2M4N8P1R5T9W3';
  it('is not muted by a placeholder word elsewhere on the line', () => {
    expect(scanForSecrets(added(`k = "${key}" // sample`), 'a.js')).toHaveLength(1);
  });
  it('matches project keys and ignores a bare quoted PEM header', () => {
    expect(scanForSecrets(added(`k = "sk-proj-${'aB3_'.repeat(8)}"`), 'a.js')).toHaveLength(1);
    expect(scanForSecrets(added('if (s.startsWith("-----BEGIN PRIVATE KEY-----")) {}'), 'a.js')).toEqual([]);
  });
});

describe('decisions', () => {
  const finding = {
    ruleId: 'vuln.osv', type: 'security' as const, severity: 'high' as const, confidence: 1, filePath: 'package.json',
    lineStart: 1, lineEnd: 1, title: 't', description: 'd', codeSnippet: 'lodash@4.17.15',
  };
  it('does not suppress by version prefix', () => {
    const of = (match: string) => applyDecisions([finding], [{ ruleId: 'vuln.osv', match, reason: 'why' }]).suppressed.length;
    expect([of('lodash@4.17.1'), of('lodash@4.17.15'), of('lodash')]).toEqual([0, 1, 1]);
  });
  it('requires a path for secret rules', () => {
    expect(parseDecisions('{"decisions":[{"ruleId":"secret.format","match":"abc","reason":"why"}]}').error).toContain('path');
  });
});
