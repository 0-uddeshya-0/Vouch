# Azure DevOps, GitLab CI and other CI systems

Vouch has no host-specific adapter. The CLI works wherever you have Node 20, `git`, and a checkout with
history. The integration is: run `vouch review`, fail on exit code `1`, publish the SARIF.

## Azure DevOps Pipelines

```yaml
steps:
  - checkout: self
    fetchDepth: 0
  - task: NodeTool@0
    inputs: { versionSpec: '20.x' }
  - script: |
      git clone --depth 1 https://github.com/0-uddeshya-0/Vouch $(Agent.TempDirectory)/vouch
      cd $(Agent.TempDirectory)/vouch && corepack enable && pnpm install --frozen-lockfile
      pnpm --filter @vouch/types --filter @vouch/config --filter @vouch/core --filter @vouch/cli build
    displayName: Build Vouch
  - script: >
      node $(Agent.TempDirectory)/vouch/packages/cli/dist/cli.js review
      --base origin/$(System.PullRequest.TargetBranchName) --format sarif > $(Build.ArtifactStagingDirectory)/vouch.sarif;
      exit 0
    displayName: Vouch (report)
  - script: >
      node $(Agent.TempDirectory)/vouch/packages/cli/dist/cli.js review
      --base origin/$(System.PullRequest.TargetBranchName)
    displayName: Vouch (gate)
```

The first run always exits `0` so the report is kept; the second fails the build on proof-tier findings.
Pull `vouch.sarif` from the build artifacts, or with the SARIF SAST Scans Tab extension.

Maven projects: `scan` and `sbom` read the direct dependencies in `pom.xml` (literal or locally defined
versions only, no transitives). `review` does not check Maven additions; secrets and CI-config rules still
run on the diff. For scheduled monitoring run `vouch scan` in a scheduled pipeline.

## GitLab CI

```yaml
vouch:
  image: node:20
  script:
    - git fetch origin $CI_MERGE_REQUEST_TARGET_BRANCH_NAME
    - git clone --depth 1 https://github.com/0-uddeshya-0/Vouch /tmp/vouch
    - (cd /tmp/vouch && corepack enable && pnpm install --frozen-lockfile && pnpm --filter @vouch/types --filter @vouch/config --filter @vouch/core --filter @vouch/cli build)
    - node /tmp/vouch/packages/cli/dist/cli.js review --base origin/$CI_MERGE_REQUEST_TARGET_BRANCH_NAME
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
```

## Anything else

```bash
node packages/cli/dist/cli.js review --base origin/main; echo $?
```

These snippets are illustrative and have not been run on those platforms; adjust variable names to your
setup.
