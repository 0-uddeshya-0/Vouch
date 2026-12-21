# Rules

Every finding carries a stable `ruleId`. Use it in [`vouch.json`](configuration.md) to switch a rule off
and in SARIF output as the rule identifier. Blocking means the rule can satisfy the
[blocking predicate](../concepts/how-vouch-decides.md); every other rule is advisory.

| Rule id | Detects | Typical confidence | Blocks |
|---|---|---|---|
| `hallucination.npm` | A package declared in `package.json` or imported in JS/TS that npm does not have | 0.95 declared unscoped, 0.7 declared scoped, 0.7 / 0.6 imported | only at 0.9 and above |
| `hallucination.pypi` | A package declared in `requirements.txt` / `pyproject.toml`, or imported in Python, that PyPI does not have | 0.9 declared, 0.5 imported | only at 0.9 and above |
| `secret.format` | A credential in a known format (cloud keys, tokens, private keys: 12 formats) with placeholders filtered | high | yes (`high`/`critical`) |
| `secret.entropy` | A long high-entropy value assigned to a secret-looking name, as a backstop for formats not covered | 0.5 | no (low severity) |
| `vuln.osv` | An added dependency version with a known advisory in [OSV](https://osv.dev), aggregated per package, with the version that fixes it. `MAL-` advisories are `critical`; an advisory with no published severity is `medium` | 1.0 | yes if `high`/`critical` |
| `deps.unused` | A dependency added to a manifest that the PR's code never imports | medium | no |
| `deps.redundant` | A second library for something already added (for example two HTTP clients) | medium | no |
| `deps.native-alternative` | A package the runtime now provides natively | low | no |
| `deps.lockfile-drift` | `package.json` gained dependencies while the tracked lockfile did not change | 0.6 | no |
| `ci.expression-injection` | Attacker-controlled GitHub context (PR title, branch name, comment text) expanded inside a workflow script | 0.7 | no |
| `ci.unpinned-action` | A third-party action referenced by tag or branch instead of a commit SHA (`actions/*` and `github/*` are exempt) | 0.6 | no |
| `ci.permissions` | `permissions: write-all`, or a `pull_request_target` workflow that checks out the PR head | 0.7 to 0.8 | no |
| `ci.curl-pipe-shell` | `curl ... \| sh` in a workflow, Dockerfile, Makefile or shell script | 0.7 | no |
| `llm.review` | Optional model-written observation (only when the LLM tier is enabled) | capped at 0.89 | never |

## How the rules read the diff

All rules look at **added lines** of the pull-request diff, plus the file list of the repository tree
(used to recognise first-party Python modules and tracked lockfiles). Removed lines are ignored, and
version bumps are not reported as new unused dependencies. When a patch holds only part of a file and the
parser cannot read the fragment, imports are recovered line by line.

Files skipped by the entropy scanner: lockfiles, minified and map files, snapshots, Markdown/MDX/text/RST,
HTML/SVG, IFC models, and test or fixture files (a fake credential in a test is test data; the
format-based `secret.format` rule still applies everywhere).

Not detected yet: see [limits](../ROADMAP.md#known-limits).
