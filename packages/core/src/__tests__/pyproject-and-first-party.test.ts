import { parseAddedPyprojectDeps } from '../parsers/pyproject';
import { collectFirstPartyPythonModules } from '../parsers/first-party';
import { createPypiAnalyzer } from '../analyzers/pypi';
import { RegistryClient } from '../parsers/registry-client';

const names = (patch: string): string[] => parseAddedPyprojectDeps(patch).map((d) => d.name);

describe('parseAddedPyprojectDeps', () => {
  it('reads PEP 735 group arrays and ignores mypy override keys (BehaviorCI#2 / Recognition#5)', () => {
    const patch = [
      '@@ -10,0 +11,6 @@',
      '+[dependency-groups]',
      '+dev = ["pytest>=8"]',
      '+',
      '+[[tool.mypy.overrides]]',
      '+module = ["foo.*"]',
      '+follow_imports = "skip"',
    ].join('\n');
    expect(names(patch)).toEqual(['pytest']);
  });

  it('reads Poetry dependencies by key and skips python', () => {
    const patch = [
      '@@ -5,3 +5,4 @@',
      ' [tool.poetry.dependencies]',
      ' python = "^3.12"',
      '+requests = "^2.31"',
    ].join('\n');
    const deps = parseAddedPyprojectDeps(patch);
    expect(deps).toEqual([{ name: 'requests', line: 7 }]);
  });

  it('reads PEP 621 multi-line dependencies and reports real file line numbers', () => {
    const patch = [
      '@@ -3,4 +3,5 @@',
      ' dependencies = [',
      '   "httpx>=0.27",',
      '+  "express-auth-slop>=1.0",',
      '+  "rich",',
      ' ]',
    ].join('\n');
    expect(parseAddedPyprojectDeps(patch)).toEqual([
      { name: 'express-auth-slop', line: 5 },
      { name: 'rich', line: 6 },
    ]);
  });

  it('stays silent on keys whose table is not visible in the hunk', () => {
    const patch = ['@@ -1,0 +1,3 @@', '+module = ["foo"]', '+follow_imports = "skip"', '+python_version = "3.12"'].join('\n');
    expect(names(patch)).toEqual([]);
  });

  it('accepts only strongly dependency-shaped strings when the array opener is outside the hunk', () => {
    const patch = [
      '@@ -40,3 +40,5 @@',
      ' "pydantic>=2",',
      '+"typer[all]>=0.12",',
      '+"machine-learning",',
      '+"Programming Language :: Python :: 3",',
    ].join('\n');
    expect(names(patch)).toEqual(['typer']);
  });

  it('ignores metadata keys, URL direct references and removed lines', () => {
    const patch = [
      '@@ -1,5 +1,5 @@',
      ' [project]',
      '-name = "old"',
      '+name = "vouch"',
      '+version = "0.1.0"',
      '+requires-python = ">=3.12"',
      '+dependencies = ["pkg @ https://example.com/pkg.whl"]',
    ].join('\n');
    expect(names(patch)).toEqual([]);
  });
});

describe('collectFirstPartyPythonModules', () => {
  it('treats top-level packages, root modules and src/ layouts as first-party', () => {
    const mods = collectFirstPartyPythonModules([
      'recognition/models.py',
      'tests/helpers.py',
      'main.py',
      'src/mypkg/core.py',
      'README.md',
      'services/payments/payments_core/__init__.py',
    ]);
    expect([...mods].sort()).toEqual(
      ['main', 'mypkg', 'payments_core', 'recognition', 'services', 'src', 'tests'].sort()
    );
  });

  it('ignores non-python files', () => {
    expect(collectFirstPartyPythonModules(['docs/guide.md', 'package.json']).size).toBe(0);
  });
});

describe('pypi analyzer confidence', () => {
  const notFound = {
    getPypiPackage: async () => ({ name: 'x', exists: false, verified: true }),
  } as unknown as RegistryClient;

  it('is high-confidence for a declared dependency but low for an import', async () => {
    const analyzer = createPypiAnalyzer(notFound);
    const declared = await analyzer.analyzePyprojectToml(
      ['@@ -1,0 +1,2 @@', '+dependencies = ["nonexistentpkg123>=1"]'].join('\n'),
      'pyproject.toml'
    );
    expect(declared.findings).toHaveLength(1);
    expect(declared.findings[0].confidence).toBeGreaterThanOrEqual(0.9);

    const imported = await analyzer.analyzeImportStatement('nonexistentpkg123', 'a.py', 1, 'import nonexistentpkg123');
    expect(imported?.confidence).toBeLessThan(0.9);
  });

  it('reports the real file line of a declared dependency', async () => {
    const analyzer = createPypiAnalyzer(notFound);
    const res = await analyzer.analyzePyprojectToml(
      ['@@ -3,2 +3,3 @@', ' dependencies = [', '+  "nonexistentpkg123>=1",', ' ]'].join('\n'),
      'pyproject.toml'
    );
    expect(res.findings.map((f) => f.lineStart)).toEqual([4]);
  });
});
