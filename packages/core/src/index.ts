export { LLMRouter } from './llm/llm-router';
export type { LLMRouterConfig, LLMAnalysisResult, VouchMode } from './llm/types';
export {
  checkVulnerabilities,
  collectManifestPackages,
  extractNpmPackagesFromPatch,
  normalizeVersion,
} from './analyzers/osv-scanner';
export type { PackageRef } from './analyzers/osv-scanner';
export { createNpmAnalyzer, npmAnalyzer } from './analyzers/npm';
export type { NpmAnalyzer } from './analyzers/npm';
export { createPypiAnalyzer, pypiAnalyzer } from './analyzers/pypi';
export type { PypiAnalyzer } from './analyzers/pypi';
export {
  analyzeDependencyQuality,
  analyzeDeclaredDependencies,
  DEPENDENCY_OVERLAP_GROUPS,
  NATIVE_PACKAGE_ALTERNATIVES,
} from './analyzers/quality-analyzer';
export type { QualityAnalyzerInput } from './analyzers/quality-analyzer';
export type { NativeAlternativeInfo, OverlapGroup } from './analyzers/quality-maps';
export { analyzePullRequest } from './engine/analyze-pull-request';
export type { AnalyzePullRequestInput, AnalyzePullRequestResult, EngineFile } from './engine/analyze-pull-request';
export { evaluateMaintainerGate, isTestFile, referencesIssue } from './gate/maintainer-gate';
export type { GateInput, GateItem, GateResult } from './gate/maintainer-gate';
export { scanForSecrets } from './security/secrets';
export { entropyScanner } from './security/entropy';
export {
  VOUCH_COMMENT_MARKER,
  formatResolvedComment,
  buildCheckRunPresentation,
  classifyFinding,
  formatPRComment,
  hasBlockingFindings,
} from './github/comment-formatter';
export type { CommentMeta, FormattedFinding } from './github/comment-formatter';
export { CheckRunManager } from './github/check-run';
export {
  extractTypeScriptImports,
  extractPythonImports,
  extractPackageName,
  extractTopLevelModule,
  isNodeBuiltin,
  isPythonStandardLibrary,
  dependencyParseLogger,
} from './parsers/dependency-parser';
export type { TypeScriptImport, PythonImport } from './parsers/dependency-parser';
export { parseAddedPyprojectDeps } from './parsers/pyproject';
export type { PyprojectDependency } from './parsers/pyproject';
export { collectFirstPartyPythonModules } from './parsers/first-party';
export { extractAddedNpmDependencies } from './parsers/manifest-fragments';
export type { AddedManifestDependency } from './parsers/manifest-fragments';
export { RegistryClient, defaultRegistryClient, registryClientLogger } from './parsers/registry-client';
export type {
  NpmPackageInfo,
  PypiPackageInfo,
  RegistryClientOptions,
  RegistryCacheAdapter,
} from './parsers/registry-client';
export { getInstallationOctokit } from './github/installation-octokit';
export { auditLogger } from './audit/logger';
export {
  CONFIG_FILENAMES,
  DEFAULT_REPO_CONFIG,
  clearRepoConfigCache,
  fetchRepoConfig,
  fetchDecisions,
  meetsSlopThreshold,
  repoConfigFileSchema,
  resolveRepoConfig,
  shouldIgnorePackage,
} from './config/repo-config';
export type { RepoConfig, RepoConfigFile } from './config/repo-config';
export { applyDecisions, parseDecisions, DECISIONS_PATH } from './config/decisions';
export type { Decision } from './config/decisions';
export { addedLinesPatch, packageJsonDependencyPatch } from './parsers/manifest-diff';
export { isPackageJsonPath } from './engine/analyze-pull-request';
