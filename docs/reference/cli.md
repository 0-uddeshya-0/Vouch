# CLI reference

```
vouch review [--base <ref>] [--format text|json|sarif] [--fail-on blocking|never] [--no-osv]
vouch scan   [dir] [--sbom <file>] [--format text|json|sarif] [--fail-on low|medium|high|critical|never]
vouch sbom   [dir] [-o <file>]
vouch --version | --help
```

## `review`

Diffs `<ref>...HEAD` (merge-base diff, like a pull request) and runs every rule on the added lines.
`--base` defaults to the first of `origin/HEAD`, `origin/main`, `origin/master`, `main`, `master` that
exists. The repository file list comes from `git ls-files`. Reads `vouch.json` from the working
directory.

| Flag | Meaning |
|---|---|
| `--format` | `text` (default), `json` (`{ findings, gate }`), or `sarif` |
| `--fail-on blocking` | exit `1` if any finding satisfies the [blocking predicate](../concepts/how-vouch-decides.md) (default) |
| `--fail-on never` | always exit `0` |
| `--no-osv` | skip the OSV network lookup (registry lookups still happen) |

## `scan`

Reads `package-lock.json` (lockfile v2/v3) and exactly pinned `requirements.txt` entries (`name==1.2.3`)
in `dir` (default `.`), then queries OSV for every component. Version ranges cannot be resolved without a
lockfile and are skipped. `pnpm-lock.yaml`, `yarn.lock`, Poetry and Maven lockfiles are not read yet
([roadmap](../ROADMAP.md)).

## `sbom`

Writes a CycloneDX 1.5 JSON document of the same components; see [formats](formats.md).

## Exit codes

| Code | Meaning |
|---|---|
| `0` | nothing at or above the threshold |
| `1` | findings at or above the threshold |
| `2` | usage error, invalid `vouch.json`, no supported lockfile, or (`scan`) OSV unreachable |

`review` prints a warning on stderr when the OSV lookup was incomplete but still returns its normal code,
because registry-based proof does not depend on OSV. `scan` returns `2`, since OSV is its only source.

## Network and privacy

`review` sends package *names* to registry.npmjs.org and pypi.org, and names plus versions to api.osv.dev.
It never uploads source code or diffs. `--no-osv` skips the OSV call only; the registry lookups that
prove a hallucinated package always need network access.
