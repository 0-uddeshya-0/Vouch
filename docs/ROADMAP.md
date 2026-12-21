# Roadmap and limits

## Shipped

- GitHub App: webhook, queue, gate checklist, check run, single updating comment, dashboard.
- Evidence tiers and one blocking predicate; real line numbers; first-party Python detection;
  table-aware `pyproject.toml` parsing; entropy backstop restricted to secret-looking assignments.
- Shared engine (`@vouch/core/engine`), stable rule ids, per-rule `off` switches.
- Advisory rules for GitHub workflows, `curl | sh`, and lockfile drift.
- CLI (`review`, `scan`, `sbom`), SARIF 2.1.0, CycloneDX 1.5, composite GitHub Action, browser extension.
- Reviewed suppressions (`.vouch/decisions.json`), read from the target branch only.
- Lockfile readers for npm, pnpm, Yarn, pip pins, Poetry, uv and direct Maven dependencies.
- Scheduled monitoring through the Action's `scan` command.
- Real advisory severity and fixed version on `vuln.osv`; line-by-line import recovery for partial hunks.
- `ruleId` stored per finding.

## Next

1. **Replay corpus**: freeze the audited pull requests as test fixtures so a rule change shows its effect
   on real reviews before it ships.
2. **Filter and trend by rule** in the dashboard.
3. **Publish** the CLI to npm, the extension to the Chrome Web Store, and tag releases, so the Action can
   download instead of build.

## Known limits

- Recall is unmeasured on pull requests from other people: the audit corpus is mostly the owner's repos.
- Workspace-style `@scope/pkg` imports can look like missing npm packages; they only warn.
- OSV is the only vulnerability source; no EPSS or KEV prioritisation, and no reachability analysis.
- No licence checks or policy engine. Maven support covers direct versions in `pom.xml` only; no Gradle.
- No Azure DevOps or GitLab *adapter* (the CLI is the integration), no CRA or other regulatory claims.
- The hosted instance runs on free infrastructure and sleeps when idle.

## Deliberately not planned

Trust scores, auto-merge or auto-close, cloning your repository, sending source code to a third party.
