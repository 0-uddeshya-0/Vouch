# Use the CLI

The CLI runs the same engine as the GitHub App (`analyzePullRequest`), so a rule fix lands in every
surface at once. It needs only Node 20+ and `git`. It does not need the database, Redis, or any App
secret.

## Build it

```bash
git clone https://github.com/0-uddeshya-0/Vouch && cd Vouch
corepack enable && pnpm install
pnpm --filter @vouch/types --filter @vouch/config --filter @vouch/core --filter @vouch/cli build
alias vouch="node $PWD/packages/cli/dist/cli.js"
```

A published npm package is on the [roadmap](../ROADMAP.md); today the CLI is built from source.

## Review a branch

From inside any git repository:

```bash
vouch review                      # diff against origin/main (or master)
vouch review --base origin/develop --format sarif > vouch.sarif
```

Exit code `1` means at least one *proof-tier* finding (a package declared in a manifest that the
registry has never heard of, or a high/critical secret or vulnerability). Everything else is advisory
and exits `0`. Use `--fail-on never` to report without failing.

## Scan dependencies and produce an SBOM

```bash
vouch scan                       # package-lock.json + pinned requirements.txt vs OSV
vouch scan --sbom bom.json       # also write CycloneDX 1.5
vouch sbom -o bom.json           # only the SBOM
```

`scan` exits `1` at or above `--fail-on` (default `high`), and `2` if OSV could not be reached, so a
network failure never looks like a clean result.

See the [CLI reference](../reference/cli.md) for every flag.
