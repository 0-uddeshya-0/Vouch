import { parseUnifiedDiff } from '../git';
import { toSarif } from '../sarif';
import { componentsFromPackageLock, componentsFromRequirements, purl, toCycloneDx } from '../sbom';
import { severityAtLeast } from '../report';

describe('parseUnifiedDiff', () => {
  const diff = [
    'diff --git a/src/a.ts b/src/a.ts',
    'index 111..222 100644',
    '--- a/src/a.ts',
    '+++ b/src/a.ts',
    '@@ -1,1 +1,2 @@',
    ' const a = 1;',
    "+import x from 'y';",
    'diff --git a/new.txt b/new.txt',
    'new file mode 100644',
    'index 0000000..333',
    '--- /dev/null',
    '+++ b/new.txt',
    '@@ -0,0 +1 @@',
    '+hi',
    'diff --git a/gone.txt b/gone.txt',
    'deleted file mode 100644',
    'index 444..0000000',
    '--- a/gone.txt',
    '+++ /dev/null',
    '@@ -1 +0,0 @@',
    '-bye',
    'diff --git a/img.png b/img.png',
    'index 555..666 100644',
    'Binary files a/img.png and b/img.png differ',
  ].join('\n');

  it('splits files, statuses and hunks; keeps patchless binaries', () => {
    const files = parseUnifiedDiff(diff);
    expect(files.map((f) => [f.filename, f.status])).toEqual([
      ['src/a.ts', 'modified'],
      ['new.txt', 'added'],
      ['gone.txt', 'removed'],
      ['img.png', 'modified'],
    ]);
    expect(files[0].patch.startsWith('@@ -1,1 +1,2 @@')).toBe(true);
    expect(files[3].patch).toBe('');
  });
});

describe('sbom', () => {
  it('reads npm lockfile v3 packages, skipping root and links, nested names intact', () => {
    const lock = JSON.stringify({
      lockfileVersion: 3,
      packages: {
        '': { name: 'app', version: '1.0.0' },
        'node_modules/zod': { version: '3.22.4' },
        'node_modules/@scope/pkg': { version: '1.2.3' },
        'node_modules/a/node_modules/zod': { version: '3.0.0' },
        'node_modules/linked': { version: '1.0.0', link: true },
      },
    });
    const c = componentsFromPackageLock(lock);
    expect(c.map((x) => `${x.name}@${x.version}`)).toEqual(['zod@3.22.4', '@scope/pkg@1.2.3', 'zod@3.0.0']);
  });

  it('reads only exactly pinned requirements', () => {
    const c = componentsFromRequirements('Requests==2.31.0\nflask>=2\n# c\nurllib3[socks]==2.0.7 ; python_version>"3"\n');
    expect(c.map((x) => `${x.name}@${x.version}`)).toEqual(['requests@2.31.0', 'urllib3@2.0.7']);
  });

  it('emits CycloneDX 1.5 with package URLs', () => {
    expect(purl({ name: '@scope/pkg', version: '1.0.0', ecosystem: 'npm' })).toBe('pkg:npm/%40scope/pkg@1.0.0');
    const doc = toCycloneDx([{ name: 'requests', version: '2.31.0', ecosystem: 'PyPI', source: 'r' }], 'app', '0.1.0') as {
      specVersion: string;
      components: Array<{ purl: string }>;
    };
    expect(doc.specVersion).toBe('1.5');
    expect(doc.components[0].purl).toBe('pkg:pypi/requests@2.31.0');
  });
});

describe('sarif', () => {
  it('maps severity to level and keeps real line numbers', () => {
    const sarif = toSarif(
      [{ ruleId: 'vuln.osv', type: 'security', severity: 'high', confidence: 0.9, filePath: 'package.json', lineStart: 31, lineEnd: 31, title: 't', description: 'd' }],
      '0.1.0'
    ) as { version: string; runs: Array<{ results: Array<{ level: string; locations: Array<{ physicalLocation: { region: { startLine: number } } }> }> }> };
    expect(sarif.version).toBe('2.1.0');
    expect(sarif.runs[0].results[0].level).toBe('error');
    expect(sarif.runs[0].results[0].locations[0].physicalLocation.region.startLine).toBe(31);
  });
});

describe('severityAtLeast', () => {
  it('orders severities and treats unknown thresholds as never met', () => {
    expect(severityAtLeast('critical', 'high')).toBe(true);
    expect(severityAtLeast('medium', 'high')).toBe(false);
    expect(severityAtLeast('critical', 'never')).toBe(false);
  });
});
