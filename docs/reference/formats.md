# Report formats

## SARIF 2.1.0

`vouch review --format sarif` and `vouch scan --format sarif` emit one run with tool `Vouch`.

- `ruleId` is the Vouch [rule id](rules.md); every distinct id is listed under `tool.driver.rules`.
- `level`: `critical`/`high` map to `error`, `medium` to `warning`, `low`/`info` to `note`.
- `locations[0].physicalLocation` has the file URI and the real start/end line in the new file.
- `properties.confidence` and `properties.type` carry the evidence tier information.

GitHub code scanning, Azure DevOps (with the SARIF viewer extension), GitLab and SonarQube
(external issues import) can ingest it; see the [integration guides](../integrations/other-ci.md).

## CycloneDX 1.5

`vouch sbom` and `vouch scan --sbom` write `bomFormat: CycloneDX`, `specVersion: 1.5` with one
`library` component per package: `name`, `version`, and a `purl` (`pkg:npm/%40scope/name@1.0.0`,
`pkg:pypi/requests@2.31.0`). No hashes, licences or dependency graph are included yet, so treat it as a
component inventory, not a complete SBOM for regulatory submission.

## JSON

`--format json` returns the raw findings (`ruleId`, `type`, `severity`, `confidence`, `filePath`,
`lineStart`, `lineEnd`, `title`, `description`, `codeSnippet`) and, for `review`, the gate result.
