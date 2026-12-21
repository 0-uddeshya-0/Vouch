import type { FindingInput } from '@vouch/types';
import {
  DEFAULT_REPO_CONFIG,
  meetsSlopThreshold,
  shouldIgnorePackage,
  type RepoConfig,
} from '../config/repo-config';
import {
  extractAddedNpmDependencies,
  isRegistryInstallableRange,
} from '../parsers/manifest-fragments';
import { newFileLineOfQuotedKey } from '../parsers/diff-lines';
import { extractPackageName } from '../parsers/module-utils';
import {
  DEPENDENCY_OVERLAP_GROUPS,
  NATIVE_PACKAGE_ALTERNATIVES,
} from './quality-maps';

export type { NativeAlternativeInfo, OverlapGroup } from './quality-maps';
export { DEPENDENCY_OVERLAP_GROUPS, NATIVE_PACKAGE_ALTERNATIVES } from './quality-maps';

export interface QualityAnalyzerInput {
  /** Unified diff for package.json (or full file); used for line numbers and added deps */
  packageJsonPatch: string;
  filePath?: string;
  /**
   * Top-level npm package names extracted from PR source imports (TS/JS).
   * Pass an empty array if only analyzing package.json.
   */
  importedPackages: readonly string[];
  repoConfig?: RepoConfig;
}

function normalizePkg(name: string): string {
  return extractPackageName(name.trim()).toLowerCase();
}

/**
 * Dependency keys that a '-' row removes or rewrites. A version bump or a
 * trailing-comma edit shows the same key as '-' and '+'; that is an edit of an
 * existing dependency, not a newly added one.
 */
function removedDependencyKeys(patch: string): Set<string> {
  const keys = new Set<string>();
  for (const row of patch.split(/\r?\n/)) {
    if (!row.startsWith('-') || row.startsWith('---')) {
      continue;
    }
    const m = row.slice(1).match(/^\s*"((?:@[^"/]+\/)?[^"]+)"\s*:/);
    if (m) {
      keys.add(normalizePkg(m[1]));
    }
  }
  return keys;
}

function parseAddedDependenciesFromPatch(patch: string): string[] {
  // Tolerates JSON fragments from edits to an existing package.json.
  // workspace:/file:/git deps are internal wiring, not slop candidates.
  const rewritten = removedDependencyKeys(patch);
  return extractAddedNpmDependencies(patch)
    .filter((dep) => isRegistryInstallableRange(dep.versionRange))
    .filter((dep) => !rewritten.has(normalizePkg(dep.name)))
    .map((dep) => dep.name);
}

/** Keys the patch shows inside a `devDependencies` block (only when the block header is visible). */
function devDependencyNames(patch: string): Set<string> {
  const names = new Set<string>();
  let inside = false;
  for (const row of patch.split(/\r?\n/)) {
    if (row.startsWith('-')) {
      continue;
    }
    const text = row.slice(1);
    if (/^\s*"devDependencies"\s*:\s*\{/.test(text)) {
      inside = true;
    } else if (row.startsWith('@@') || /^\s*\}/.test(text)) {
      inside = false;
    } else if (inside) {
      const key = /^\s*"([^"]+)"\s*:/.exec(text)?.[1];
      if (key) {
        names.add(key);
      }
    }
  }
  return names;
}

/** Real new-file line of the dependency, or null when the patch does not add it. */
function lineForDependencyInPatch(patch: string, dep: string): number | null {
  return newFileLineOfQuotedKey(patch, dep);
}

function buildFinding(
  pkg: string,
  filePath: string,
  line: number,
  title: string,
  description: string,
  severity: 'low' | 'medium',
  repoConfig: RepoConfig
): FindingInput | null {
  if (!meetsSlopThreshold(severity, repoConfig)) {
    return null;
  }
  return {
    ruleId: title.startsWith('Unused')
      ? 'deps.unused'
      : title.startsWith('Redundant')
        ? 'deps.redundant'
        : 'deps.native-alternative',
    type: 'anti-pattern',
    severity,
    confidence: 1.0,
    filePath,
    lineStart: line,
    lineEnd: line,
    title,
    description,
    codeSnippet: pkg,
  };
}

function checkNativeAlternatives(
  packages: Set<string>,
  filePath: string,
  patch: string,
  findings: FindingInput[],
  repoConfig: RepoConfig
): void {
  for (const pkg of packages) {
    if (shouldIgnorePackage(pkg, repoConfig)) {
      continue;
    }
    const key = pkg.toLowerCase();
    const info = NATIVE_PACKAGE_ALTERNATIVES[key];
    if (!info) {
      continue;
    }
    const line = lineForDependencyInPatch(patch, pkg);
    if (line === null) {
      continue; // imported but not declared in this diff: no manifest line to point at
    }
    const finding = buildFinding(
      pkg,
      filePath,
      line,
      `Native alternative available for ${pkg}`,
      `${info.explanation} Prefer: ${info.alternative}.`,
      'medium',
      repoConfig
    );
    if (finding) {
      findings.push(finding);
    }
  }
}

function checkRedundancy(
  packages: Set<string>,
  filePath: string,
  patch: string,
  findings: FindingInput[],
  repoConfig: RepoConfig
): void {
  const alreadyFlagged = new Set<string>();

  for (const group of DEPENDENCY_OVERLAP_GROUPS) {
    const present = group.packages.filter((p) => packages.has(normalizePkg(p)));
    if (present.length < 2) {
      continue;
    }
    const others = present.join(', ');
    for (const pkg of present) {
      if (shouldIgnorePackage(pkg, repoConfig)) {
        continue;
      }
      const norm = normalizePkg(pkg);
      if (alreadyFlagged.has(norm)) {
        continue;
      }
      alreadyFlagged.add(norm);
      const line = lineForDependencyInPatch(patch, pkg);
      if (line === null) {
        continue;
      }
      const finding = buildFinding(
        pkg,
        filePath,
        line,
        `Redundant dependency: ${pkg}`,
        `${group.explanation} Detected overlapping package(s) in this change: ${others}.`,
        'medium',
        repoConfig
      );
      if (finding) {
        findings.push(finding);
      }
    }
  }
}

function checkUnusedDeclared(
  declared: string[],
  imported: Set<string>,
  filePath: string,
  patch: string,
  findings: FindingInput[],
  repoConfig: RepoConfig
): void {
  for (const dep of declared) {
    if (shouldIgnorePackage(dep, repoConfig)) {
      continue;
    }
    const norm = normalizePkg(dep);
    if (imported.has(norm)) {
      continue;
    }
    const line = lineForDependencyInPatch(patch, dep);
    if (line === null) {
      continue;
    }
    const finding = buildFinding(
      dep,
      filePath,
      line,
      `Unused dependency: ${dep}`,
      `Package \`${dep}\` was added to package.json but no import of \`${dep}\` was found in the PR diff. Remove it or add a usage.`,
      'low',
      repoConfig
    );
    if (finding) {
      findings.push(finding);
    }
  }
}

/**
 * Deterministic "slop detector" for dependency quality (redundancy, native replacements, unused deps).
 */
export function analyzeDependencyQuality(input: QualityAnalyzerInput): FindingInput[] {
  const repoConfig = input.repoConfig ?? DEFAULT_REPO_CONFIG;
  const filePath = input.filePath ?? 'package.json';
  const patch = input.packageJsonPatch;
  const declared = parseAddedDependenciesFromPatch(patch);
  const imported = new Set(input.importedPackages.map(normalizePkg));

  const union = new Set<string>();
  for (const d of declared) {
    if (!shouldIgnorePackage(d, repoConfig)) {
      union.add(normalizePkg(d));
    }
  }
  for (const i of imported) {
    if (!shouldIgnorePackage(i, repoConfig)) {
      union.add(i);
    }
  }

  const findings: FindingInput[] = [];

  checkNativeAlternatives(union, filePath, patch, findings, repoConfig);
  checkRedundancy(union, filePath, patch, findings, repoConfig);
  // devDependencies are tooling run from scripts and config, so "never imported" says nothing about them.
  const dev = devDependencyNames(patch);
  const runtime = declared.filter((d) => !dev.has(d) && !d.startsWith('@types/'));
  checkUnusedDeclared(runtime, imported, filePath, patch, findings, repoConfig);

  return onePerPackage(findings);
}

/**
 * A package that is unused makes "native alternative" advice moot, and one
 * line per package is enough: keep the most actionable finding for each.
 */
function onePerPackage(findings: FindingInput[]): FindingInput[] {
  const rank = (f: FindingInput): number =>
    f.title.startsWith('Unused') ? 0 : f.title.startsWith('Redundant') ? 1 : 2;
  const best = new Map<string, FindingInput>();
  for (const f of findings) {
    const key = (f.codeSnippet ?? f.title).toLowerCase();
    const current = best.get(key);
    if (!current || rank(f) < rank(current)) {
      best.set(key, f);
    }
  }
  return [...best.values()];
}

/**
 * Analyze from an explicit dependency list (e.g. unit tests) without a real patch.
 */
export function analyzeDeclaredDependencies(
  dependencies: readonly string[],
  importedPackages: readonly string[] = [],
  filePath = 'package.json',
  repoConfig: RepoConfig = DEFAULT_REPO_CONFIG
): FindingInput[] {
  const body = JSON.stringify(
    {
      dependencies: Object.fromEntries(dependencies.map((d) => [d, '1.0.0'])),
    },
    null,
    2
  );
  const patch = `@@ -0,0 +1,10 @@\n${body.split('\n').map((l) => `+${l}`).join('\n')}\n`;
  return analyzeDependencyQuality({
    packageJsonPatch: patch,
    filePath,
    importedPackages,
    repoConfig,
  });
}
