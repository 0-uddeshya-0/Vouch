# Configuration: `vouch.json`

Place `vouch.json` (or `.vouchrc.json`) at the repository root. The GitHub App reads it from the default
branch (cached for five minutes); the CLI reads it from the base ref of the diff (or the working tree with
`--local-config`). All keys are optional.

```json
{
  "gate": "external",
  "requireTests": true,
  "requireLinkedIssue": false,
  "slopThreshold": 0.5,
  "ignoreScopes": ["@acme"],
  "ignoreDependencies": ["legacy-logger"],
  "rules": {
    "secret.entropy": "off",
    "ci.unpinned-action": "off"
  }
}
```

| Key | Type | Default | Meaning |
|---|---|---|---|
| `gate` | `"external"` \| `"all"` \| `"off"` | `"external"` | Who the [Maintainer Gate](../concepts/maintainer-gate.md) enforces on |
| `requireTests` | boolean | `true` | Gate row: tests must accompany source changes |
| `requireLinkedIssue` | boolean | `false` | Gate row: title or body must reference an issue |
| `slopThreshold` | number 0 to 1 | `0.5` | Minimum severity score for dependency-slop suggestions |
| `ignoreScopes` | string[] | `[]` | npm scopes never looked up on the registry |
| `ignoreDependencies` | string[] | `[]` | exact package names never reported |
| `rules` | `{ [ruleId]: "off" }` | `{}` | Switch individual [rules](rules.md) off. Unknown ids are ignored |

An invalid file is rejected as a whole (the App falls back to defaults; the CLI prints the validation
error and exits `2`).

## `.vouch/decisions.json`

Accepted findings, each with a reason and optional expiry. See
[recorded decisions](../concepts/tuning.md#recorded-decisions).

## Environment (self-hosted App only)

`DATABASE_URL`, `REDIS_URL`, `GITHUB_APP_ID`, `GITHUB_PRIVATE_KEY`, `GITHUB_WEBHOOK_SECRET`,
`VOUCH_DASHBOARD_URL`, and optionally `VOUCH_MODE` (`zero-cost` is the deterministic default; LLM modes
need `ANTHROPIC_API_KEY` or an Ollama URL). The CLI needs none of them.
