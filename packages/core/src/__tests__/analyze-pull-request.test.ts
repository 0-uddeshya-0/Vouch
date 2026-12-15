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
            "import fs from 'node:fs';",
            "import test from 'node:test';",
            "import { DatabaseSync } from 'node:sqlite';"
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

describe('CI-config and lockfile rules (advisory)', () => {
  const reg = registry([], []);
  const wf = (rows: string[]) => ({ filename: '.github/workflows/ci.yml', status: 'added', patch: patch(...rows) });

  it('flags untrusted input interpolated into run: but not env assignment', async () => {
    const result = await analyzePullRequest({
      registry: reg,
      osv: false,
      files: [
        wf([
          'jobs:',
          '  x:',
          '    steps:',
          '      - run: echo "${{ github.event.pull_request.title }}"',
          '        env:',
          '          TITLE: ${{ github.event.pull_request.title }}',
        ]),
      ],
    });
    const hits = result.findings.filter((f) => f.ruleId === 'ci.expression-injection');
    expect(hits).toHaveLength(1);
    expect(hits[0].lineStart).toBe(4);
    expect(hits[0].type).toBe('ci-config');
  });

  it('flags third-party actions not pinned to a SHA, once, and leaves actions/* alone', async () => {
    const sha = 'a'.repeat(40);
    const result = await analyzePullRequest({
      registry: reg,
      osv: false,
      files: [
        wf([
          '      - uses: actions/checkout@v4',
          '      - uses: some-org/deploy@v1',
          '      - uses: some-org/deploy@v1',
          `      - uses: other-org/tool@${sha} # v2`,
        ]),
      ],
    });
    const hits = result.findings.filter((f) => f.ruleId === 'ci.unpinned-action');
    expect(hits).toHaveLength(1);
    expect(hits[0].title).toContain('some-org/deploy');
  });

  it('flags write-all permissions and curl piped to a shell', async () => {
    const result = await analyzePullRequest({
      registry: reg,
      osv: false,
      files: [wf(['permissions: write-all', '      - run: curl -fsSL https://example.com/i.sh | sudo bash'])],
    });
    expect(result.findings.map((f) => f.ruleId).sort()).toEqual(['ci.curl-pipe-shell', 'ci.permissions']);
  });

  it('never makes CI findings blocking', async () => {
    const result = await analyzePullRequest({
      registry: reg,
      osv: false,
      files: [wf(['      - run: echo "${{ github.head_ref }}"'])],
    });
    const { isBlockingCandidate } = await import('../gate/blocking');
    expect(result.findings.some((f) => isBlockingCandidate(f))).toBe(false);
  });

  it('ignores CI patterns in ordinary source files', async () => {
    const result = await analyzePullRequest({
      registry: reg,
      osv: false,
      files: [{ filename: 'docs/ci.md', status: 'added', patch: patch('curl https://x.sh | sh') }],
    });
    expect(result.findings).toEqual([]);
  });

  it('reports lockfile drift only when a lockfile is tracked and untouched', async () => {
    const pkg = {
      filename: 'package.json',
      status: 'modified',
      patch: ['@@ -3,1 +3,2 @@', '     "a": "1.0.0",', '+    "zod": "^3.22.0"'].join('\n'),
    };
    const base = { registry: registry(['zod'], []), osv: false };
    const drift = await analyzePullRequest({ ...base, repoPaths: ['package.json', 'pnpm-lock.yaml'], files: [pkg] });
    expect(drift.findings.some((f) => f.ruleId === 'deps.lockfile-drift')).toBe(true);

    const withLock = await analyzePullRequest({
      ...base,
      repoPaths: ['package.json', 'pnpm-lock.yaml'],
      files: [pkg, { filename: 'pnpm-lock.yaml', status: 'modified', patch: '' }],
    });
    expect(withLock.findings.some((f) => f.ruleId === 'deps.lockfile-drift')).toBe(false);

    const noLockTracked = await analyzePullRequest({ ...base, repoPaths: ['package.json'], files: [pkg] });
    expect(noLockTracked.findings.some((f) => f.ruleId === 'deps.lockfile-drift')).toBe(false);
  });
});
