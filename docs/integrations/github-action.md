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
      - uses: actions/checkout@v6
        with:
          fetch-depth: 0             # the diff needs the base commit
      - uses: 0-uddeshya-0/Vouch@main
        with:
          sarif-file: vouch.sarif
      - uses: github/codeql-action/upload-sarif@v4
        if: always()
        with:
          sarif_file: vouch.sarif
```

## Scheduled scan (continuous monitoring)

A pull-request check only sees what is added. `command: scan` checks every component already in your
lockfiles, so an advisory published next month still reaches you:

```yaml
name: vouch-scan
on:
  schedule:
    - cron: '17 6 * * *'
  workflow_dispatch:

permissions:
  contents: read

jobs:
  scan:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6
      - uses: 0-uddeshya-0/Vouch@main
        with:
          command: scan
          fail-on: high
```

The job fails when something at or above `fail-on` is found, and GitHub notifies you the way it does for
any failed scheduled workflow.

## Inputs

| Input | Default | Meaning |
|---|---|---|
| `command` | `review` | `review` checks the pull request diff; `scan` checks every lockfile |
| `base` | the pull request base SHA | `review`: ref to diff against |
| `directory` | `.` | `scan`: where to look for lockfiles |
| `format` | `text` | `text`, `json` or `sarif` for the log output |
| `fail-on` | `blocking` (review), `high` (scan) | `never` to report without failing the job; `scan` also takes `low` to `critical` |
| `sarif-file` | none | also write SARIF here |

The Action builds the CLI from source at the pinned ref on every run (`pnpm install` plus `tsc`), which
takes about a minute. Pin to a tag or commit SHA rather than `main` once releases exist, and note the
irony: Vouch's own `ci.unpinned-action` rule would flag `@main`. This repository runs the Action on
itself in [`.github/workflows/vouch.yml`](../../.github/workflows/vouch.yml).
