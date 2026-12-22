# Suppressing and tuning

Vouch is meant to be quiet. When it is wrong, fix it at the narrowest level that works.

| Situation | Do this |
|---|---|
| A whole rule is noise for your repo | `"rules": { "secret.entropy": "off" }` in `vouch.json` |
| An internal scope looks like a missing package | `"ignoreScopes": ["@acme"]` |
| One dependency is intentional | `"ignoreDependencies": ["legacy-logger"]` |
| One finding is accepted, with a reason | a [recorded decision](#recorded-decisions) |
| You do not want the gate at all | `"gate": "off"` |
| A finding is wrong in general | open an issue with the rule id and the line; wrong findings are treated as bugs |

Rule ids are listed in the [rules reference](../reference/rules.md). Unknown ids in `rules` are ignored,
so a config written for a newer Vouch does not break an older one.

## Recorded decisions

To accept one specific finding, record why in `.vouch/decisions.json`:

```json
{
  "decisions": [
    {
      "ruleId": "vuln.osv",
      "match": "lodash@4.17.15",
      "reason": "Not reachable: only used in a build script. Upgrade tracked in PAY-142.",
      "expires": "2027-03-31"
    },
    { "ruleId": "secret.format", "path": "examples/", "reason": "Published sample keys" }
  ]
}
```

`secret.*` decisions need a `path`: the matched text is the line itself, so text alone could be copied to hide a
new secret. For `vuln.osv`, `match` is a package name (`lodash`) or an exact version (`lodash@4.17.15`), never a
prefix.

| Field | Required | Meaning |
|---|---|---|
| `ruleId` | yes | the [rule](../reference/rules.md) being accepted |
| `path` | `path` or `match` | exact file, or a directory prefix ending in `/` |
| `match` | `path` or `match` | at least 3 characters found in the finding's title or snippet |
| `reason` | yes | shown wherever the finding is listed as suppressed |
| `expires` | no | `YYYY-MM-DD`; after it, the finding comes back |

The file is read from the **target** branch (the App uses the default branch, the CLI the base ref), so
a decision takes effect only after someone has merged it, and a pull request cannot mute its own
findings. An invalid file mutes nothing.
