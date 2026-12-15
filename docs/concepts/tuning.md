# Suppressing and tuning

Vouch is meant to be quiet. When it is wrong, fix it at the narrowest level that works.

| Situation | Do this |
|---|---|
| A whole rule is noise for your repo | `"rules": { "secret.entropy": "off" }` in `vouch.json` |
| An internal scope looks like a missing package | `"ignoreScopes": ["@acme"]` |
| One dependency is intentional | `"ignoreDependencies": ["legacy-logger"]` |
| You do not want the gate at all | `"gate": "off"` |
| A finding is wrong in general | open an issue with the rule id and the line; wrong findings are treated as bugs |

Rule ids are listed in the [rules reference](../reference/rules.md). Unknown ids in `rules` are ignored,
so a config written for a newer Vouch does not break an older one.

Per-finding suppression with a recorded reason and expiry, reviewed on the target branch so an author
cannot silence their own finding, is planned (see the [roadmap](../ROADMAP.md)). It is not implemented
yet.
