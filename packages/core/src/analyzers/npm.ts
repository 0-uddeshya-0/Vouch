import type { FindingInput } from '@vouch/types';
import {
  DEFAULT_REPO_CONFIG,
  shouldIgnorePackage,
  type RepoConfig,
} from '../config/repo-config';
import {
  extractAddedNpmDependencies,
  isRegistryInstallableRange,
} from '../parsers/manifest-fragments';
import { RegistryClient, defaultRegistryClient } from '../parsers/registry-client';
import { newFileLineOfQuotedKey } from '../parsers/diff-lines';
import { extractPackageName } from '../parsers/module-utils';

export type NpmAnalyzer = {
  analyzePackageJson(patch: string, filePath: string): Promise<{ findings: FindingInput[] }>;
  analyzeImportStatement(
    packageName: string,
    filePath: string,
    line: number,
    raw: string
  ): Promise<FindingInput | null>;
};

/**
 * A package NAMED in package.json that the registry 404s cannot be installed:
 * proof (unless scoped, where a private registry may serve it). An IMPORT of an
 * unknown name is only a hint: it can be a workspace package or a path alias.
 */
function npmConfidence(packageName: string, declared: boolean): number {
  const scoped = packageName.startsWith('@');
  if (declared) {
    return scoped ? 0.7 : 0.95;
  }
  return scoped ? 0.6 : 0.7;
}

function createAnalyzeImportCore(registry: RegistryClient, repoConfig: RepoConfig) {
  return async function analyzeImportCore(
    packageName: string,
    filePath: string,
    line: number,
    raw: string,
    declared: boolean
  ): Promise<FindingInput | null> {
    if (shouldIgnorePackage(packageName, repoConfig)) {
      return null;
    }
    const meta = await registry.getNpmPackage(packageName);
    if (meta.exists) {
      return null;
    }
    // Only report when the registry definitively returned 404. A failed lookup
    // (outage, rate limit) must never block a PR with a false hallucination.
    if (!meta.verified) {
      return null;
    }
    return {
      ruleId: 'hallucination.npm',
      type: 'hallucination',
      severity: 'medium',
      confidence: npmConfidence(packageName, declared),
      filePath,
      lineStart: line,
      lineEnd: line,
      title: `npm package not found: ${packageName}`,
      description: `The import references \`${raw}\` but the package \`${packageName}\` does not exist on the public npm registry.`,
      codeSnippet: raw,
    };
  };
}

export function createNpmAnalyzer(
  registry: RegistryClient,
  repoConfig: RepoConfig = DEFAULT_REPO_CONFIG
): NpmAnalyzer {
  const analyzeImportCore = createAnalyzeImportCore(registry, repoConfig);

  return {
    async analyzePackageJson(patch: string, filePath: string): Promise<{ findings: FindingInput[] }> {
      const findings: FindingInput[] = [];
      // Handles both whole-file additions (valid JSON) and lines added to an
      // existing manifest (JSON fragments).
      const deps = extractAddedNpmDependencies(patch);
      for (const { name, versionRange } of deps) {
        // workspace:/file:/git deps never resolve via the registry — skip.
        if (!isRegistryInstallableRange(versionRange)) {
          continue;
        }
        const pkg = extractPackageName(name);
        if (!pkg) {
          continue;
        }
        const line = newFileLineOfQuotedKey(patch, name) ?? 1;
        const f = await analyzeImportCore(pkg, filePath, line, name, true);
        if (f) {
          findings.push(f);
        }
      }
      return { findings };
    },

    async analyzeImportStatement(
      packageName: string,
      filePath: string,
      line: number,
      raw: string
    ): Promise<FindingInput | null> {
      return analyzeImportCore(packageName, filePath, line, raw, false);
    },
  };
}

/** Default analyzer using the in-memory registry client */
export const npmAnalyzer = createNpmAnalyzer(defaultRegistryClient);
