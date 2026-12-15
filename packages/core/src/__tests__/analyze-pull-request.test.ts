import { analyzePullRequest } from '../engine/analyze-pull-request';
import { DEFAULT_REPO_CONFIG, resolveRepoConfig } from '../config/repo-config';
import type { RegistryClient } from '../parsers/registry-client';

/** Registry stub: only the listed names exist; everything else is a verified 404. */
function registry(npm: string[], pypi: string[]): RegistryClient {
  return {
    getNpmPackage: async (name: string) => ({ name, exists: npm.includes(name), verified: true }),
    getPypiPackage: async (name: string) => ({ name, exists: pypi.includes(name.toLowerCase()), verified: true }),
  } as unknown as RegistryClient;
}

const patch = (...rows: string[]): string => ['@@ -1,0 +1,' + rows.length + ' @@', ...rows.map((r) => '+' + r)].join('\n');

describe('analyzePullRequest', () => {
  it('blocks a hallucinated package declared in package.json, anchored to its real line', async () => {
    const result = await analyzePullRequest({
      registry: registry(['zod'], []),
      osv: false,
      files: [
        {
          filename: 'package.json',
          status: 'modified',
          patch: ['@@ -30,2 +30,3 @@', '     "zod": "^3.22.0",', '+    "express-auth-slop": "^1.0.0",', '     "x": "1"'].join('\n'),
        },
      ],
    });
    const f = result.findings.find((x) => x.ruleId === 'hallucination.npm');
    expect(f?.confidence).toBeGreaterThanOrEqual(0.9);
    expect(f?.lineStart).toBe(31);
  });

  it('treats an unknown import as a low-confidence hint, never proof', async () => {
    const result = await analyzePullRequest({
      registry: registry([], []),
      osv: false,
      files: [{ filename: 'src/a.ts', status: 'added', patch: patch("import x from 'some-unknown-pkg';") }],
    });
    const f = result.findings.find((x) => x.ruleId === 'hallucination.npm');
    expect(f).toBeDefined();
    expect(f!.confidence).toBeLessThan(0.9);
  });

  it('ignores URL imports, relative imports and node builtins', async () => {
    const result = await analyzePullRequest({
      registry: registry([], []),
      osv: false,
      files: [
        {
          filename: 'src/a.ts',
          status: 'added',
          patch: patch(
            "import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js';",
            "import { b } from './b';",
            "import fs from 'node:fs';"
          ),
        },
      ],
    });
    expect(result.findings).toEqual([]);
  });

  it('skips first-party Python modules found in the repo tree, but still flags an unknown dependency', async () => {
    const result = await analyzePullRequest({
      registry: registry([], ['requests']),
      osv: false,
      repoPaths: ['recognition/__init__.py', 'recognition/models.py'],
      files: [
        {
          filename: 'app.py',
          status: 'added',
          patch: patch('from recognition.models import Y', 'import requests', 'import nonexistentpkg123'),
        },
      ],
    });
    const hints = result.findings.filter((f) => f.ruleId === 'hallucination.pypi').map((f) => f.codeSnippet);
    expect(hints).toEqual(['import nonexistentpkg123']);
  });

  it('honours per-rule off switches from vouch.json', async () => {
    const config = resolveRepoConfig({ rules: { 'hallucination.npm': 'off' } });
    const result = await analyzePullRequest({
      registry: registry([], []),
      osv: false,
      config,
      files: [{ filename: 'src/a.ts', status: 'added', patch: patch("import x from 'some-unknown-pkg';") }],
    });
    expect(result.findings).toEqual([]);
  });

  it('reports an OSV outage without losing the other findings', async () => {
    const result = await analyzePullRequest({
      registry: registry(['lodash'], []),
      files: [
        {
          filename: 'package.json',
          status: 'modified',
          patch: ['@@ -5,1 +5,2 @@', '     "a": "1",', '+    "lodash": "4.17.15"'].join('\n'),
        },
      ],
      fetchImpl: (async () => {
        throw new Error('osv down');
      }) as unknown as typeof fetch,
    });
    expect(result.osvError).toBe('osv down');
    expect(result.findings.some((f) => f.ruleId === 'deps.unused' || f.ruleId === 'deps.native-alternative')).toBe(true);
  });

  it('tags every finding with a stable ruleId', async () => {
    const result = await analyzePullRequest({
      registry: registry([], []),
      osv: false,
      files: [
        { filename: 'src/a.ts', status: 'added', patch: patch("import x from 'some-unknown-pkg';", 'const apiKey = "AKIAIPADSP4PJ7HZ6Q2B";') },
      ],
      config: DEFAULT_REPO_CONFIG,
    });
    expect(result.findings.length).toBeGreaterThan(1);
    for (const f of result.findings) {
      expect(f.ruleId).toMatch(/^[a-z]+\.[a-z-]+$/);
    }
  });
});
