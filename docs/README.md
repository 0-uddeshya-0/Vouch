# Vouch documentation

Vouch is an evidence gate for pull requests. It checks what a change *adds* (packages, secrets,
vulnerable versions, CI configuration) against public facts, and reports only what it can back up.
Everything deterministic runs first; the optional LLM tier runs last and can never block a merge.

## Start here

| I want to... | Read |
|---|---|
| Add Vouch to my GitHub repo | [Install the GitHub App](getting-started/github-app.md) |
| Run Vouch in Azure DevOps, GitLab, Jenkins or on my laptop | [Use the CLI](getting-started/cli.md) |
| Run the whole platform myself | [Self-hosting](getting-started/self-hosting.md) |
| Understand why Vouch said what it said | [How Vouch decides](concepts/how-vouch-decides.md) |

## Concepts

- [How Vouch decides](concepts/how-vouch-decides.md): evidence tiers, confidence, what can block a PR
- [The Maintainer Gate](concepts/maintainer-gate.md): the per-PR checklist
- [Suppressing and tuning](concepts/tuning.md): turning rules off, ignoring packages, false positives

## Reference

- [Rules](reference/rules.md): every rule id, what it detects, how sure it is
- [Configuration (`vouch.json`)](reference/configuration.md)
- [CLI](reference/cli.md): commands, flags, exit codes
- [Report formats](reference/formats.md): SARIF 2.1.0, CycloneDX 1.5, JSON

## Integrations

- [GitHub Action](integrations/github-action.md)
- [Azure DevOps, GitLab CI and other CI systems](integrations/other-ci.md)
- [Dependency-Track](integrations/dependency-track.md)
- [SonarQube](integrations/sonarqube.md)
- [Browser extension](integrations/browser-extension.md)

## Project

- [Architecture](ARCHITECTURE.md) and [Product requirements](PRD.md)
- [Deployment](DEPLOYMENT.md), [Operations](OPERATIONS.md), [Security and access](SECURITY-ACCESS.md)
- [Roadmap and limits](ROADMAP.md)
- [Contributing](../CONTRIBUTING.md), [Security policy](../SECURITY.md)
