import {
  analyzeDeclaredDependencies,
  analyzeDependencyQuality,
} from '../analyzers/quality-analyzer';

describe('quality-analyzer', () => {
  it('flags lodash, axios, and uuid with explicit native or overlap reasoning', () => {
    const findings = analyzeDeclaredDependencies(
      ['lodash', 'axios', 'uuid'],
      ['lodash', 'axios', 'uuid']
    );

    const byPkg = (pkg: string) =>
      findings.filter((f) => f.codeSnippet === pkg || f.title.includes(pkg));

    expect(byPkg('uuid').length).toBeGreaterThan(0);
    expect(byPkg('uuid').some((f) => f.description.includes('crypto.randomUUID'))).toBe(true);

    expect(byPkg('axios').length).toBeGreaterThan(0);
    expect(
      byPkg('axios').some(
        (f) => f.description.includes('fetch') || f.description.includes('overlapping')
      )
    ).toBe(true);

    expect(byPkg('lodash').length).toBeGreaterThan(0);
    expect(
      byPkg('lodash').some(
        (f) =>
          f.description.includes('lodash') &&
          (f.description.includes('ramda') ||
            f.description.includes('native') ||
            f.description.includes('Array'))
      )
    ).toBe(true);

    for (const f of findings) {
      expect(f.type).toBe('anti-pattern');
      expect(f.confidence).toBe(1);
      expect(['low', 'medium']).toContain(f.severity);
    }
  });

  it('flags redundancy when lodash and ramda are both declared', () => {
    const findings = analyzeDeclaredDependencies(['lodash', 'ramda'], ['lodash', 'ramda']);
    const redundancy = findings.filter((f) => f.title.startsWith('Redundant dependency'));
    expect(redundancy.length).toBeGreaterThanOrEqual(2);
    expect(
      redundancy.some(
        (f) => f.description.includes('lodash') && f.description.includes('ramda')
      )
    ).toBe(true);
  });

  it('flags unused dependencies not present in import list', () => {
    const findings = analyzeDeclaredDependencies(['left-pad', 'react'], ['react']);
    expect(findings.some((f) => f.title.includes('left-pad') && f.title.includes('Unused'))).toBe(
      true
    );
    expect(findings.some((f) => f.description.includes('no import'))).toBe(true);
  });

  it('does not flag react when it is imported', () => {
    const patch = `@@ -1,2 +1,3 @@
+    "react": "18.0.0",
`;
    const findings = analyzeDependencyQuality({
      packageJsonPatch: patch,
      importedPackages: ['react'],
    });
    expect(findings.some((f) => f.title.includes('Unused') && f.codeSnippet === 'react')).toBe(
      false
    );
  });

  it('reports one finding per package: unused wins over native-alternative advice', () => {
    const findings = analyzeDeclaredDependencies(['lodash'], []);
    expect(findings).toHaveLength(1);
    expect(findings[0].title).toBe('Unused dependency: lodash');
  });

  it('does not call a version bump or comma edit an added dependency (LogPose#9, Vouch#3)', () => {
    const patch = [
      '@@ -33,6 +33,6 @@',
      '     "express": "^4.19.0",',
      '-    "nodemailer": "^9.0.5",',
      '+    "nodemailer": "^10.6.7",',
      '-    "zod": "^3.22.4"',
      '+    "zod": "^3.22.4",',
      '+    "new-dep": "^1.0.0"',
    ].join('\n');
    const findings = analyzeDependencyQuality({ packageJsonPatch: patch, importedPackages: [] });
    expect(findings.map((f) => f.title)).toEqual(['Unused dependency: new-dep']);
  });

  it('anchors findings to the real new-file line, not the row index in the patch', () => {
    const patch = [
      '@@ -30,3 +30,5 @@',
      '     "fastify": "^4.26.0",',
      '+    "left-pad": "^1.3.0",',
      '+    "moment": "^2.30.0",',
      '     "zod": "^3.22.4"',
    ].join('\n');
    const findings = analyzeDependencyQuality({ packageJsonPatch: patch, importedPackages: [] });
    const lines = Object.fromEntries(findings.map((f) => [f.codeSnippet, f.lineStart]));
    expect(lines['left-pad']).toBe(31);
    expect(lines['moment']).toBe(32);
  });

  it('skips native-alternative advice for packages imported but not declared in the diff', () => {
    const patch = ['@@ -1,2 +1,3 @@', ' {', '+  "name": "x",', ' }'].join('\n');
    const findings = analyzeDependencyQuality({ packageJsonPatch: patch, importedPackages: ['lodash'] });
    expect(findings).toEqual([]);
  });
});
