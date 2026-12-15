# Roadmap and limits

## Shipped

- GitHub App: webhook, queue, gate checklist, check run, single updating comment, dashboard.
- Evidence tiers and one blocking predicate; real line numbers; first-party Python detection;
  table-aware `pyproject.toml` parsing; entropy backstop restricted to secret-looking assignments.
- Shared engine (`@vouch/core/engine`), stable rule ids, per-rule `off` switches.
- Advisory rules for GitHub workflows, `curl | sh`, and lockfile drift.
- CLI (`review`, `scan`, `sbom`), SARIF 2.1.0, CycloneDX 1.5, composite GitHub Action, browser extension.

## Next

1. **Replay corpus**: freeze the 26 audited pull requests as test fixtures so a rule change shows its effect
   on real reviews before it ships.
2. **Fix the partial-hunk recall gap**: a line-wise import fallback when the parser fails on a fragment.
3. **Suppression with a paper trail**: `.vouch/decisions.json` read from the *target* branch only, with a
   reason, an expiry and a fingerprint per finding.
4. **Store `ruleId` in Postgres** so the dashboard can filter and trend by rule.
5. **Lockfile readers**: `pnpm-lock.yaml`, `yarn.lock`, Poetry, then Maven `pom.xml`.
6. **Continuous monitoring** (Dependency-Track style): re-check recorded components daily against new
   advisories. Self-hosted first; the free hosted tier would use a scheduled workflow, so it would be
   daily rather than real-time.
7. **Publish** the CLI to npm and tag releases, so the Action can download instead of build.

## Known limits

- Modified source files: when a patch shows only part of a file the import parser can fail on the
  fragment and the file's imports are skipped silently.
- Recall is unmeasured on pull requests from other people: the audit corpus is mostly the owner's repos.
- Workspace-style `@scope/pkg` imports can look like missing npm packages; they only warn.
- OSV is the only vulnerability source; no EPSS or KEV prioritisation.
- No licence checks, no policy engine, no Maven/Gradle, no Azure DevOps or GitLab *adapter* (the CLI is the
  integration), no CRA or other regulatory claims.
- The hosted instance runs on free infrastructure and sleeps when idle.

## Deliberately not planned

Trust scores, auto-merge or auto-close, cloning your repository, sending source code to a third party.
