# Dependency-Track

Vouch is not a Dependency-Track replacement. Dependency-Track is a continuously-monitored component
inventory with a policy engine; Vouch is a per-pull-request evidence check. They fit together:

| Question | Tool |
|---|---|
| "Is the package this PR adds real, and is anything in it malicious or vulnerable *right now*?" | Vouch, at review time |
| "A CVE was published today. Which of our deployed projects are affected?" | Dependency-Track, continuously |

## Feeding Dependency-Track from Vouch

Vouch writes a [CycloneDX 1.5](../reference/formats.md#cyclonedx-15) document that Dependency-Track can
import:

```bash
vouch sbom -o bom.json
curl -X PUT "$DTRACK_URL/api/v1/bom" \
  -H "X-Api-Key: $DTRACK_API_KEY" -H "Content-Type: application/json" \
  -d "{\"projectName\":\"my-app\",\"projectVersion\":\"$BRANCH\",\"autoCreate\":true,\"bom\":\"$(base64 < bom.json | tr -d '\n')\"}"
```

(Adapt `projectName`/`projectVersion` to your project structure, for example one version per branch.)

## What Vouch does not do (yet)

- It does not call the Dependency-Track API itself, or evaluate licence or operational policies.
- It keeps no component history. A [scheduled scan](github-action.md#scheduled-scan-continuous-monitoring)
  re-checks the current lockfiles daily, but it has no portfolio view, audit trail or notifications of
  its own.
- Its SBOM lists components and versions only (see the [files it reads](../reference/cli.md#scan)): no
  hashes, licences or dependency tree.
- It reports OSV advisories, not the NVD/GitHub/Snyk/Sonatype feeds Dependency-Track can combine.

For a portfolio of deployed projects, run Dependency-Track beside Vouch rather than expecting Vouch to
be it.
