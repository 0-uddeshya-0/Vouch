/** False positives found by running Vouch on its own pull request. */
import { analyzePullRequest } from '../engine/analyze-pull-request';
import type { RegistryClient } from '../parsers/registry-client';

const nothingExists = {
  // Only the workspace import is unknown to npm; an unknown package would mask its "unused" finding.
  getNpmPackage: async (name: string) => ({ name, exists: !name.startsWith('@acme/'), verified: true }),
  getPypiPackage: async (name: string) => ({ name, exists: false, verified: true }),
} as unknown as RegistryClient;

const added = (filename: string, lines: string[]) => ({
  filename,
  status: 'added',
  patch: `@@ -0,0 +1,${lines.length} @@\n${lines.map((l) => `+${l}`).join('\n')}`,
});

const run = (files: ReturnType<typeof added>[], repoPaths: string[] = []) =>
  analyzePullRequest({ files, repoPaths, registry: nothingExists, osv: false });

describe('self-review false positives', () => {
  it('does not report a workspace package as missing from npm', async () => {
    const file = added('apps/api/src/app.ts', ["import { env } from '@acme/config/env';"]);
    expect((await run([file], ['packages/config/package.json'])).findings).toEqual([]);
    expect((await run([file], ['package.json'])).findings.map((f) => f.ruleId)).toEqual(['hallucination.npm']);
  });

  it('does not call tooling in devDependencies unused', async () => {
    const file = added('package.json', [
      '{',
      '  "dependencies": {',
      '    "left-pad": "1.3.0"',
      '  },',
      '  "devDependencies": {',
      '    "jest": "^29.0.0"',
      '  }',
      '}',
    ]);
    const unused = (await run([file])).findings.filter((f) => f.ruleId === 'deps.unused');
    expect(unused.map((f) => f.codeSnippet)).toEqual(['left-pad']);
  });

  it('does not call fixture requirements unused', async () => {
    const file = added('packages/cli/test-fixtures/requirements.txt', ['requests==2.33.0']);
    expect((await run([file])).findings.filter((f) => f.ruleId === 'deps.unused')).toEqual([]);
  });
});
