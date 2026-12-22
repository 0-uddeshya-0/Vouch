/**
 * Standalone entry point: the analysis engine without the GitHub App plumbing
 * (no env validation, no Octokit, no database). Used by the CLI and CI Action.
 *
 *   import { analyzePullRequest } from '@vouch/core/engine';
 */
export { analyzePullRequest } from './engine/analyze-pull-request';
export type { AnalyzePullRequestInput, AnalyzePullRequestResult, EngineFile } from './engine/analyze-pull-request';
export { evaluateMaintainerGate } from './gate/maintainer-gate';
export type { GateResult, GateItem } from './gate/maintainer-gate';
export { isBlockingCandidate, PROOF_CONFIDENCE } from './gate/blocking';
export { DEFAULT_REPO_CONFIG, repoConfigFileSchema, resolveRepoConfig } from './config/repo-config';
export type { RepoConfig } from './config/repo-config';
export { RegistryClient } from './parsers/registry-client';
export { checkVulnerabilities } from './analyzers/osv-scanner';
export type { PackageRef } from './analyzers/osv-scanner';
export { applyDecisions, parseDecisions, DECISIONS_PATH } from './config/decisions';
export type { Decision } from './config/decisions';
export { addedLinesPatch, packageJsonDependencyPatch } from './parsers/manifest-diff';
