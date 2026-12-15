# The Maintainer Gate

A short checklist at the top of the Vouch comment. It answers "is this PR ready for a human?".

| Check | Passes when | Notes |
|---|---|---|
| All packages exist | no proof-tier hallucination | unverified imports show as a warning, not a failure |
| No secrets or vulnerable versions | no `high`/`critical` security finding | lower severities show as a warning |
| Tests accompany code changes | a test file changed alongside source | data, i18n, generated, build and config files do not count as source |
| Linked issue | the title or body references an issue | off by default (`requireLinkedIssue`) |
| Dependency hygiene | no unused, redundant or natively-replaceable dependency added | advisory |

## Who it is strict for

`gate` in `vouch.json`:

- `external` (default): failures block PRs from contributors who are not owner, member or collaborator;
  for your own team the same checklist is shown as advice.
- `all`: enforce for everyone.
- `off`: no gate; findings are still reported.

When the checklist has unmet advisory rows but no findings, the check run is `neutral` and says so
("no findings, N advisory gate checks unmet"); it never claims the PR "passed".
