/**
 * The analysis engine: one pure-ish entry point that turns the changed files of
 * a pull request into findings.
 *
 * Every surface calls this - the GitHub App worker, the demo, and (next) the CLI,
 * the CI Action and the browser extension - so a fix to a rule lands once and
 * every surface gets it. It knows nothing about GitHub, queues or databases:
 * callers supply the file patches, the repo path list and a registry client.
 */

import type { FindingInput } from '@vouch/types';
import { checkVulnerabilities, collectManifestPackages } from '../analyzers/osv-scanner';
import { createNpmAnalyzer } from '../analyzers/npm';
import { analyzeCiConfig } from '../analyzers/ci-config';
import { createPypiAnalyzer } from '../analyzers/pypi';
import {
  analyzeDeclaredDependencies,
  analyzeDependencyQuality,
} from '../analyzers/quality-analyzer';
import { applyDecisions, type Decision } from '../config/decisions';
import { DEFAULT_REPO_CONFIG, type RepoConfig } from '../config/repo-config';
import {
  extractPackageName,
  extractPythonImports,
  extractTopLevelModule,
  extractTypeScriptImports,
  isNodeBuiltin,
  isPythonStandardLibrary,
} from '../parsers/dependency-parser';
import { extractAddedNpmDependencies } from '../parsers/manifest-fragments';
import { addedLinesWithNumbers } from '../parsers/diff-lines';
import { collectFirstPartyPythonModules } from '../parsers/first-party';
import { addedLinesPatch, packageJsonDependencyPatch } from '../parsers/manifest-diff';
import { parseAddedPyprojectDeps, requirementLineName } from '../parsers/pyproject';
import type { RegistryClient } from '../parsers/registry-client';
import { entropyScanner } from '../security/entropy';
import { scanForSecrets } from '../security/secrets';

export interface EngineFile {
  filename: string;
  status: string;
  /** Unified-diff patch of the file */
  patch: string;
  /** Whole file at the head; lets package.json be parsed, and stands in for a withheld diff. */
  content?: string;
  /** Whole file at the merge base; null when the change adds it. */
  baseContent?: string | null;
  /** True when the host changed the file but sent no diff. */
  omitted?: boolean;
}

export interface AnalyzePullRequestInput {
  /** Every changed file. Files without a patch (huge lockfiles, binaries) still count as touched. */
  files: readonly EngineFile[];
  /** All paths of the repository tree, used to recognise first-party Python modules. Optional. */
  repoPaths?: readonly string[];
  config?: RepoConfig;
  registry: RegistryClient;
  /** Reviewed suppressions, read from the target branch (see config/decisions.ts). */
  decisions?: readonly Decision[];
  /** Query OSV for vulnerable versions of added dependencies. Default true. */
  osv?: boolean;
  fetchImpl?: typeof fetch;
}

export interface AnalyzePullRequestResult {
  findings: FindingInput[];
  importedPackages: string[];
  /** Findings hidden by a reviewed decision */
  suppressed: Array<{ finding: FindingInput; decision: Decision }>;
  qualityFindingsCount: number;
  /** What could not be checked. Empty is the only state that means "clean". */
  unchecked: string[];
  /** Set when the OSV query failed; analysis continues without CVE findings. */
  osvError?: string;
}

export const isPackageJsonPath = (f: string): boolean => f === 'package.json' || f.endsWith('/package.json');
export const isRequirementsTxtPath = (f: string): boolean =>
  f === 'requirements.txt' || f.endsWith('/requirements.txt');
export const isPyprojectTomlPath = (f: string): boolean =>
  f === 'pyproject.toml' || f.endsWith('/pyproject.toml');

const JS_FILE = /\.(ts|tsx|js|jsx)$/;

const FIXTURE_PATH = /(^|\/)(tests?|__tests__|fixtures|test-fixtures|testdata)\//i;

/** Directory names that hold a package.json: `@scope/<name>` for one of these is a workspace package. */
function workspaceNames(repoPaths: readonly string[]): Set<string> {
  return new Set(
    repoPaths.flatMap((p) => /(?:^|\/)([^/]+)\/package\.json$/.exec(p)?.[1] ?? [])
  );
}

/** Wraps the registry so failed lookups are reported instead of passing as verified. */
function trackLookups(registry: RegistryClient, failed: Set<string>): RegistryClient {
  const note = <T extends { exists: boolean; verified: boolean }>(label: string, meta: T): T => {
    if (!meta.exists && !meta.verified) {
      failed.add(label);
    }
    return meta;
  };
  return {
    getNpmPackage: async (name: string) => note(`npm ${name}`, await registry.getNpmPackage(name)),
    getPypiPackage: async (name: string) => note(`PyPI ${name}`, await registry.getPypiPackage(name)),
  } as RegistryClient;
}

/** Top-level package/module names imported across the changed source files. */
function collectImportedPackages(files: readonly EngineFile[], firstParty: ReadonlySet<string>): string[] {
  const packages = new Set<string>();
  for (const file of files) {
    if (file.status === 'removed' || !file.patch) {
      continue;
    }
    if (JS_FILE.test(file.filename)) {
      for (const imp of extractTypeScriptImports(file.patch, file.filename)) {
        const name = extractPackageName(imp.source);
        if (name && !isNodeBuiltin(name)) {
          packages.add(name);
        }
      }
    } else if (file.filename.endsWith('.py')) {
      for (const imp of extractPythonImports(file.patch)) {
        const mod = extractTopLevelModule(imp.module);
        if (mod && !isPythonStandardLibrary(mod) && !firstParty.has(mod)) {
          packages.add(mod);
        }
      }
    }
  }
  return [...packages];
}

function parseAddedRequirementsDeps(patch: string): string[] {
  return addedLinesWithNumbers(patch).flatMap(({ text }) => requirementLineName(text) ?? []);
}

function analyzeDependencyQualityForPr(
  files: readonly EngineFile[],
  importedPackages: readonly string[],
  config: RepoConfig
): FindingInput[] {
  const findings: FindingInput[] = [];

  const packageJson = files.find((f) => isPackageJsonPath(f.filename) && f.patch);
  if (packageJson) {
    findings.push(
      ...analyzeDependencyQuality({
        packageJsonPatch: packageJson.patch,
        filePath: packageJson.filename,
        importedPackages,
        repoConfig: config,
      })
    );
  }

  const requirements = files.find(
    (f) => isRequirementsTxtPath(f.filename) && f.patch && !FIXTURE_PATH.test(f.filename)
  );
  if (requirements) {
    const deps = parseAddedRequirementsDeps(requirements.patch);
    if (deps.length > 0) {
      findings.push(...analyzeDeclaredDependencies(deps, importedPackages, requirements.filename, config));
    }
  }

  const pyproject = files.find((f) => isPyprojectTomlPath(f.filename) && f.patch);
  if (pyproject) {
    const deps = parseAddedPyprojectDeps(pyproject.patch).map((d) => d.name);
    if (deps.length > 0) {
      findings.push(...analyzeDeclaredDependencies(deps, importedPackages, pyproject.filename, config));
    }
  }

  return findings;
}

const NPM_LOCKFILES = ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'npm-shrinkwrap.json'];

/** package.json gained dependencies, the repo tracks a lockfile next to it, and the PR did not touch it. */
function analyzeLockfileDrift(
  files: readonly EngineFile[],
  repoPaths: readonly string[]
): FindingInput[] {
  if (repoPaths.length === 0) {
    return [];
  }
  const changed = new Set(files.map((f) => f.filename));
  const out: FindingInput[] = [];
  for (const file of files) {
    if (!isPackageJsonPath(file.filename) || extractAddedNpmDependencies(file.patch).length === 0) {
      continue;
    }
    const dir = file.filename.slice(0, file.filename.length - 'package.json'.length);
    const tracked = NPM_LOCKFILES.map((l) => dir + l).filter((l) => repoPaths.includes(l));
    // A monorepo may keep one lockfile at the root.
    const rootTracked = tracked.length ? tracked : NPM_LOCKFILES.filter((l) => repoPaths.includes(l));
    if (rootTracked.length === 0 || rootTracked.some((l) => changed.has(l))) {
      continue;
    }
    out.push({
      ruleId: 'deps.lockfile-drift',
      type: 'anti-pattern',
      severity: 'low',
      confidence: 0.6,
      filePath: file.filename,
      lineStart: 1,
      lineEnd: 1,
      title: `Dependencies added without updating ${rootTracked[0]}`,
      description:
        'package.json gained dependencies but the lockfile is unchanged, so CI and other contributors may install different versions than you tested.',
    });
  }
  return out;
}

export async function analyzePullRequest(
  input: AnalyzePullRequestInput
): Promise<AnalyzePullRequestResult> {
  const config = input.config ?? DEFAULT_REPO_CONFIG;
  const unchecked: string[] = [];
  const all = input.files.map((f) => {
    if (f.patch || f.status === 'removed') {
      return f;
    }
    if (f.content !== undefined) {
      return { ...f, patch: addedLinesPatch(f.content, f.baseContent) };
    }
    if (f.omitted) {
      unchecked.push(`${f.filename}: the diff was too large to read`);
    }
    return f;
  });
  const files = all.filter((f) => f.patch && f.status !== 'removed');
  // Dependency rules read parsed manifests where available; text rules keep the real diff.
  const manifests = all
    .filter((f) => f.status !== 'removed')
    .map((f) => {
      const parsed =
        f.content !== undefined && isPackageJsonPath(f.filename)
          ? packageJsonDependencyPatch(f.content, f.baseContent)
          : null;
      return parsed === null ? f : { ...f, patch: parsed };
    })
    .filter((f) => f.patch);
  const failedLookups = new Set<string>();
  const registry = trackLookups(input.registry, failedLookups);
  const npm = createNpmAnalyzer(registry, config);
  const pypi = createPypiAnalyzer(registry, config);
  const workspaces = workspaceNames(input.repoPaths ?? []);

  const firstParty = collectFirstPartyPythonModules([
    ...(input.repoPaths ?? []),
    ...input.files.map((f) => f.filename),
  ]);

  const findings: FindingInput[] = [];

  for (const { filename, patch } of files) {
    findings.push(...scanForSecrets(patch, filename));
    findings.push(...entropyScanner.scan(patch, filename));
    findings.push(...analyzeCiConfig(patch, filename));

    if (isPackageJsonPath(filename)) {
      // handled below, from the parsed manifest
    } else if (isRequirementsTxtPath(filename)) {
      findings.push(...(await pypi.analyzeRequirementsTxt(patch, filename)).findings);
    } else if (isPyprojectTomlPath(filename)) {
      findings.push(...(await pypi.analyzePyprojectToml(patch, filename)).findings);
    } else if (JS_FILE.test(filename)) {
      for (const imp of extractTypeScriptImports(patch, filename)) {
        const name = extractPackageName(imp.source);
        if (name && !isNodeBuiltin(name) && !workspaces.has(/^@[^/]+\/(.+)$/.exec(name)?.[1] ?? '')) {
          const finding = await npm.analyzeImportStatement(name, filename, imp.line, imp.source);
          if (finding) {
            findings.push(finding);
          }
        }
      }
    } else if (filename.endsWith('.py')) {
      for (const imp of extractPythonImports(patch)) {
        const mod = extractTopLevelModule(imp.module);
        if (mod && !isPythonStandardLibrary(mod) && !firstParty.has(mod)) {
          const finding = await pypi.analyzeImportStatement(mod, filename, imp.line, imp.name);
          if (finding) {
            findings.push(finding);
          }
        }
      }
    }
  }

  for (const { filename, patch } of manifests) {
    if (isPackageJsonPath(filename)) {
      findings.push(...(await npm.analyzePackageJson(patch, filename)).findings);
    }
  }

  const importedPackages = collectImportedPackages(files, firstParty);
  const quality = analyzeDependencyQualityForPr(manifests, importedPackages, config);
  findings.push(...quality);
  // Every changed file counts as "touched", including a lockfile whose diff was withheld.
  const forDrift = input.files.map((f) => manifests.find((m) => m.filename === f.filename) ?? { ...f, patch: '' });
  findings.push(...analyzeLockfileDrift(forDrift, input.repoPaths ?? []));

  let osvError: string | undefined;
  if (input.osv !== false && config.rules['vuln.osv'] !== 'off') {
    try {
      findings.push(
        ...(await checkVulnerabilities(collectManifestPackages(manifests), input.fetchImpl, () => {
          osvError = 'some OSV requests failed';
        }))
      );
    } catch (error) {
      osvError = error instanceof Error ? error.message : String(error);
    }
  }

  // "Unused" on a package that does not exist is noise: the hallucination already says to remove it.
  const missing = new Set(
    findings.filter((f) => f.type === 'hallucination').map((f) => f.codeSnippet)
  );
  const deduped = findings.filter((f) => !(f.type === 'anti-pattern' && f.codeSnippet && missing.has(f.codeSnippet)));

  const { kept, suppressed } = applyDecisions(
    deduped.filter((f) => !(f.ruleId && config.rules[f.ruleId] === 'off')),
    input.decisions ?? []
  );

  if (failedLookups.size > 0) {
    unchecked.push(`registry lookup failed for ${[...failedLookups].slice(0, 10).join(', ')}`);
  }
  if (osvError) {
    unchecked.push('known vulnerabilities: the OSV lookup was incomplete');
  }

  return {
    unchecked,
    findings: kept,
    suppressed,
    importedPackages,
    qualityFindingsCount: quality.length,
    osvError,
  };
}
