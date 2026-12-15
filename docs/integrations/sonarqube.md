# SonarQube

Vouch is not a code-quality or code-smell analyser; it does not measure coverage, duplication or
complexity, and it does not replace SonarQube's quality gate. The overlap is small and deliberate: Vouch
covers supply-chain and CI-configuration evidence that static analysers do not read.

## Show Vouch findings in SonarQube

SonarQube can import third-party SARIF as external issues:

```bash
vouch review --format sarif --fail-on never > vouch.sarif
sonar-scanner -Dsonar.sarifReportPaths=vouch.sarif
```

Imported issues appear beside native ones, filterable by the Vouch rule id. They do not influence
SonarQube's own quality-gate conditions unless you add a condition on external issues.

(`sonar.sarifReportPaths` is the documented analysis parameter for SARIF import in recent SonarQube
versions; check the exact name for your edition and version in the SonarQube documentation. This was not
tested against a live SonarQube server.)

## Ideas borrowed from SonarQube

- *Clean as You Code*: Vouch looks only at what a pull request adds, never at the existing backlog.
- *Stable rule ids and per-rule switches*: see [rules](../reference/rules.md).
- *Severity versus confidence*: a rule's severity says how bad it would be; confidence says how sure
  Vouch is. Only high confidence can block.
