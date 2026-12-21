# CLI reference

```
vouch review [--base <ref>] [--format text|json|sarif] [--fail-on blocking|never] [--no-osv] [--local-config]
vouch scan   [dir] [--sbom <file>] [--format text|json|sarif] [--fail-on low|medium|high|critical|never]
vouch sbom   [dir] [-o <file>]
vouch --version | --help
```

## `review`

Diffs `<ref>...HEAD` (merge-base diff, like a pull request) and runs every rule on the added lines.
`--base` defaults to the first of `origin/HEAD`, `origin/main`, `origin/master`, `main`, `master` that
exists. The repository file list comes from `git ls-files`.

`vouch.json` and [`.vouch/decisions.json`](../concepts/tuning.md#recorded-decisions) are read from the
**base** ref, so a change cannot relax its own review. `--local-config` reads them from the working tree
instead, which is useful while you are editing them.

| Flag | Meaning |
|---|---|
| `--format` | `text` (default), `json` (`{ findings, gate }`), or `sarif` |
| `--fail-on blocking` | exit `1` if any finding satisfies the [blocking predicate](../concepts/how-vouch-decides.md) (default) |
| `--fail-on never` | always exit `0` |
| `--no-osv` | skip the OSV network lookup (registry lookups still happen) |
| `--local-config` | read `vouch.json` and decisions from the working tree |

## `scan`

Searches `dir` (default `.`) for dependency files, up to six levels deep (skipping `node_modules`,
`vendor`, build output and virtual environments), then queries OSV for every component.

| Ecosystem | Files read |
|---|---|
| npm | `package-lock.json`, `npm-shrinkwrap.json`, `pnpm-lock.yaml`, `yarn.lock` (v1 and Berry) |
| PyPI | exactly pinned `requirements*.txt` entries (`name==1.2.3`), `poetry.lock`, `uv.lock` |
| Maven | direct dependencies in `pom.xml` whose version is literal or a property defined in the same file |

Version ranges cannot be resolved without a lockfile and are skipped. Maven transitive dependencies,
parent-POM and BOM-managed versions, and Gradle builds are not resolved.

## `sbom`

Writes a CycloneDX 1.5 JSON document of the same components; see [formats](formats.md).

## Exit codes

| Code | Meaning |
|---|---|
| `0` | nothing at or above the threshold |
| `1` | findings at or above the threshold |
| `2` | usage error, invalid `vouch.json`, a dependency file that cannot be parsed, no components found, or (`scan`) OSV unreachable |

`review` prints a warning on stderr when the OSV lookup was incomplete but still returns its normal code,
because registry-based proof does not depend on OSV. `scan` returns `2`, since OSV is its only source.

## Network and privacy

`review` sends package *names* to registry.npmjs.org and pypi.org, and names plus versions to api.osv.dev.
It never uploads source code or diffs. `--no-osv` skips the OSV call only; the registry lookups that
prove a hallucinated package always need network access.
