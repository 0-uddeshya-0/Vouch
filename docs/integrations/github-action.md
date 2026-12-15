# GitHub Action

Use the Action when you want Vouch's checks in a workflow instead of (or as well as) the GitHub App,
for example on a private fork, in an organisation that cannot install third-party Apps, or to upload
SARIF to code scanning.

```yaml
name: vouch
on: pull_request

permissions:
  contents: read
  security-events: write     # only for the SARIF upload step

jobs:
  vouch:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0             # the diff needs the base commit
      - uses: 0-uddeshya-0/Vouch@main
        with:
          sarif-file: vouch.sarif
      - uses: github/codeql-action/upload-sarif@v3
        if: always()
        with:
          sarif_file: vouch.sarif
```

| Input | Default | Meaning |
|---|---|---|
| `base` | the pull request base SHA | ref to diff against |
| `format` | `text` | `text`, `json` or `sarif` for the log output |
| `fail-on` | `blocking` | `never` to report without failing the job |
| `sarif-file` | none | also write SARIF here |

The Action builds the CLI from source at the pinned ref on every run (`pnpm install` plus `tsc`), which
takes about a minute. Pin to a tag or commit SHA rather than `main` once releases exist, and note the
irony: Vouch's own `ci.unpinned-action` rule would flag `@main`.

Status: the Action definition is validated as YAML and its commands are the ones exercised by the CLI
tests, but it has not yet run on a GitHub-hosted runner. Report anything that breaks.
