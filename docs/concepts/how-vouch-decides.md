# How Vouch decides

Vouch is built around one question: *can I prove this, or am I guessing?* A reviewer's time is wasted by
a confident wrong claim far more than by a missing one, so the engine separates the two.

## Evidence tiers

| Tier | Confidence | Example | Can it block? |
|---|---|---|---|
| **Proof** | 0.9 and above | `express-auth-slop` is *declared* in `package.json` and npm returns a definitive 404 | Yes |
| **Hint** | 0.5 to 0.7 | `import x from 'foo'` and `foo` is not on npm (it could be your own workspace package) | No, warns |
| **Advisory** | any | unpinned action, unused dependency, lockfile not updated | Never |

Why the split: an *import* that the registry has not heard of may be a workspace package, a path alias, a
private-registry package or first-party code. A name written into a *manifest* is a claim that the
package can be installed, and a registry 404 disproves it. Scoped packages (`@scope/pkg`) stay below the
proof tier because they are often private.

## What can block a pull request

One predicate, shared by the gate, the PR comment and the check run (`packages/core/src/gate/blocking.ts`):

- a `hallucination` finding with confidence of at least 0.9, or
- a `security` finding with severity `high` or `critical` (format-matched secrets, critical CVEs).

Nothing else blocks, including every `ci-config` rule. "Blocks" means the check run is `action_required`
(for contributors the [gate](maintainer-gate.md) applies to) instead of `success`/`neutral`. Vouch never
merges or closes anything.

## Absent versus unknown

"Vouch found nothing" and "Vouch could not check" are different outcomes. A failed OSV lookup is logged
and surfaced (the CLI prints a warning, or exits `2` for `scan`). One known gap: when a patch shows only
part of an existing source file, the parser can fail on the fragment and the imports in that file are not
extracted at all. Vouch does not report that case yet, so for modified (not new) source files a clean
result means "no problem in the parts Vouch could read". It is tracked in the [roadmap](../ROADMAP.md).

## No scores

Vouch does not produce a trust score. Findings are facts with a rule id, a line, a confidence and the
evidence behind them. The optional LLM tier can *add* findings, only as hints, and it is the last stage:
it can never turn a passing check into a failing one: model findings are capped below the proof tier and
cannot carry `high` or `critical` severity (`packages/core/src/llm/findings-schema.ts`).

## Line numbers

Every finding is anchored to the real line in the new version of the file (hunk headers are parsed;
context lines count, removed lines do not).
