<div align="center">

<img src="docs/assets/banner.svg" alt="Vouch — the AI code reviewer that doesn't trust AI" width="880" />

<br /><br />

[![CI](https://img.shields.io/github/actions/workflow/status/0-uddeshya-0/Vouch/ci.yml?branch=main&label=CI&style=flat-square)](https://github.com/0-uddeshya-0/Vouch/actions)
[![Install the App](https://img.shields.io/badge/GitHub%20App-install%20vouch--review-34d399?style=flat-square&logo=github)](https://github.com/apps/vouch-review)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue?style=flat-square)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.4-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Tests](https://img.shields.io/badge/tests-208%20passing-success?style=flat-square)](packages/core/src/__tests__)
[![Runs free](https://img.shields.io/badge/infra%20cost-%240%2Fmonth-22c55e?style=flat-square)](docs/DEPLOYMENT.md)

**[Install on your repo](https://github.com/apps/vouch-review)** ·
**[See a live analysis](https://github.com/0-uddeshya-0/Vouch/pull/3)** ·
[90-second local demo](#-try-it-in-90-seconds) ·
[Deploy your own (free)](#-deploy-your-own-free) ·
[Docs](docs/README.md) ·
[Architecture](docs/ARCHITECTURE.md)

</div>

---

## The problem

Maintainers are drowning. AI-written pull requests arrive five a day per
contributor, get accepted a third as often as human ones (32.7% vs 84.4%), and
carry 1.7× more defects — yet someone still has to read every one. Projects
have shut down under the load, and **19.7% of packages recommended by LLMs
don't exist** ([USENIX Security 2025](https://www.usenix.org/conference/usenixsecurity25)) —
names that slopsquatting attackers register and wait behind.

**Vouch is the gate that flips the burden of proof.** Instead of maintainers
proving a PR is broken, contributors demonstrate it holds up — *before* a human
spends a minute on it. Every check is deterministic and ships with evidence you
can verify in one click; LLM analysis is optional, runs last, and can never
block a merge.

| | Check | Evidence |
|---|---|---|
| 🛡️ | **Maintainer Gate** | per-PR verdict: packages real, tests present, issue linked, no secrets — strict for external contributors, advisory for your team |
| 👻 | **Hallucinated / slopsquatted packages** | live npm & PyPI lookup — a package *declared* in a manifest with a definitive 404 is proof; an unknown *import* is only a hint |
| 🔑 | **Committed secrets** | 12 credential formats + entropy, with placeholder filtering |
| 🚨 | **Known CVEs** | [OSV](https://osv.dev) advisory IDs with severity and the fixed version, aggregated per package |
| 🧹 | **Dependency slop** | redundant clients, native replacements, declared-but-unused |
| 🧱 | **CI & supply-chain config** | workflow script injection, unpinned third-party actions, `write-all` tokens, `curl \| sh`, lockfile drift — advisory, never blocking |
| 🧠 | **Logic flaws** *(opt-in)* | local Ollama (free) or Anthropic Haiku→Sonnet |

## What it looks like

This is a real analysis from the live instance — [see it on the PR](https://github.com/0-uddeshya-0/Vouch/pull/3):

<div align="center">
<img src="docs/assets/pr-comment.png" alt="Vouch PR comment showing a hallucinated package and lodash CVEs" width="760" />
</div>

Every comment now opens with the **Maintainer Gate** — a checklist verdict
(`🛡️ 1/5 evidence checks passed`) telling the contributor exactly what to fix
before requesting review. One comment per PR, updated in place on every push —
never a wall of stacked bot comments. A clean PR gets silence: no comment, a
green check. Findings flow into a triage dashboard with one-click dismissal:

<div align="center">
<img src="docs/assets/dashboard-findings.png" alt="Vouch dashboard with severity stats and findings table" width="760" />
</div>

## 🧰 Use it anywhere

One engine, four surfaces — a rule fix lands in all of them.

| Surface | For | Docs |
|---|---|---|
| **GitHub App** | public/private GitHub repos, zero setup | [install](docs/getting-started/github-app.md) |
| **CLI** (`vouch review / scan / sbom`) | any CI (Azure DevOps, GitLab, Jenkins), your laptop; SARIF + CycloneDX output | [CLI](docs/getting-started/cli.md) |
| **GitHub Action** | workflows, SARIF to code scanning | [Action](docs/integrations/github-action.md) |
| **Browser extension** | trust card on npm/PyPI pages, Vouch verdict on PR pages | [extension](docs/integrations/browser-extension.md) |

Vouch complements, not replaces, [Dependency-Track](docs/integrations/dependency-track.md) (continuous
component monitoring) and [SonarQube](docs/integrations/sonarqube.md) (code quality gates). What is and is
not built yet: [roadmap and limits](docs/ROADMAP.md).

## 🚀 Try it in 90 seconds

**Fastest:** if a Vouch instance is running (like the live one), installing is two clicks —
**[github.com/apps/vouch-review](https://github.com/apps/vouch-review)** → Install → open a PR. You host nothing.

**Locally, no GitHub App needed** — runs the *real* pipeline (live registry
lookups, OSV, secrets scanner) against a fixture PR full of AI-assistant mistakes:

```bash
pnpm install

# throwaway Postgres (skip if you have one on DATABASE_URL)
docker run -d --name vouch-demo-db -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=vouch -p 5433:5432 postgres:15-alpine
export DATABASE_URL="postgresql://postgres:postgres@localhost:5433/vouch?schema=public"
npx prisma migrate deploy

pnpm demo                                                     # analyze + seed
DASHBOARD_DEMO_MODE=true pnpm --filter @vouch/dashboard dev   # → localhost:3002/findings
```

No database handy? `pnpm demo --no-db` prints the analysis and writes the exact
PR comment markdown to `scripts/demo/pr-comment-preview.md`.

## 🆓 Deploy your own (free)

The whole stack runs on permanent free tiers — **$0/month**, no credit card:
the backend ships an all-in-one mode (webhook server + worker in one process)
and a `deterministic` analysis mode that needs no LLM, no API key, no GPU.

| Piece | Free host |
|-------|-----------|
| Backend (API + worker) | **Render** free web service — one [`render.yaml`](render.yaml) blueprint |
| Redis | **Render** free Key Value — declared in the blueprint, wired automatically |
| Postgres | **Neon** free |
| Dashboard | **Vercel** Hobby |

```bash
# 1. Create your GitHub App (one browser approval — correct permissions included)
node scripts/github-app/create-github-app.mjs https://<your-app>.onrender.com/webhooks/github

# 2. Render: New + → Blueprint → pick your fork. Paste the env values when prompted.
# 3. Vercel: import the repo, root apps/dashboard, set the dashboard env vars.
# 4. Install your app, share your install link. Done.
```

Step-by-step walkthrough: **[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)** ·
Day-2 runbook: **[docs/OPERATIONS.md](docs/OPERATIONS.md)**

## 🔍 How it works

```mermaid
flowchart LR
  GH[GitHub PR] --> WH[Webhook API]
  WH -->|HMAC verified, deduped| Q[(Redis / BullMQ)]
  Q --> W[Analysis Worker]
  W --> D[Deterministic pass]
  D -->|registries · secrets · slop| M[Findings]
  M --> O[OSV CVE scan] --> M
  M --> L{LLM?}
  L -->|deterministic| M
  L -->|zero-cost / full| AI[Ollama / Haiku→Sonnet] --> M
  M --> CR[Check run]
  M --> CM[PR comment]
  M --> DB[(PostgreSQL)] --> DASH[Dashboard]
```

The webhook verifies and enqueues in milliseconds; the worker analyzes only the
PR diff (repos are **never cloned**), checks every import and manifest entry
against live registries, scans for secrets, batch-queries OSV, and posts a
check run + a single self-updating comment. Findings carry an evidence tier:
only *proof* (a declared package the registry has never heard of, a high/critical
secret or CVE) can block; hints and advisories never do. A registry outage is
"unknown", not "missing", and LLM output is capped below the proof tier so it
can't block a merge. How it decides: **[docs/concepts](docs/concepts/how-vouch-decides.md)**. Full detail: **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**.

## ⚙️ Configuration

**Analysis modes** (`VOUCH_MODE`): `deterministic` *(default, $0)* ·
`zero-cost` *(local Ollama)* · `full` *(Anthropic Haiku→Sonnet, ~cents/PR)*.

**Per-repo tuning** — drop a `vouch.json` in any repo root (fetched per-PR,
cached, invalid config falls back to defaults):

```json
{
  "gate": "external",
  "requireTests": true,
  "requireLinkedIssue": false,
  "ignoreScopes": ["@mycompany"],
  "ignoreDependencies": ["legacy-logger"],
  "slopThreshold": 0.5,
  "rules": { "secret.entropy": "off" }
}
```

`gate` controls who the Maintainer Gate enforces on: `"external"` (default —
strict for outside contributors, advisory for owners/members), `"all"`, or
`"off"`. The fact-based checks (packages real, no high/critical secrets or CVEs)
and "tests accompany code" are enforced by default; `requireLinkedIssue` is
opt-in, since many repos have no issue culture. Low-severity notes (the
high-entropy secret backstop, medium CVEs) are always advisory and never block
a merge. Rule ids and every option: **[docs/reference](docs/reference/configuration.md)**.

**Accepting one finding** — record it with a reason in `.vouch/decisions.json`. It is read from the target
branch, so a pull request cannot mute itself:
**[recorded decisions](docs/concepts/tuning.md#recorded-decisions)**.

**Watching what you already ship** — `vouch scan` checks every lockfile against OSV; the Action's
`command: scan` runs it
**[on a schedule](docs/integrations/github-action.md#scheduled-scan-continuous-monitoring)**.

**Key environment variables** — see [`.env.example`](.env.example) for all:

| Variable | Purpose |
|----------|---------|
| `DATABASE_URL` / `REDIS_URL` | Postgres + Redis |
| `GITHUB_APP_ID` / `GITHUB_PRIVATE_KEY` / `GITHUB_WEBHOOK_SECRET` | GitHub App auth |
| `VOUCH_DASHBOARD_URL` | base URL for PR-comment detail links |
| `DASHBOARD_ALLOWED_LOGINS` | dashboard allowlist — **required in production** |
| `ADMIN_API_TOKEN` | enables `/api/v1` admin API (off when unset) |

## 🧑‍💻 Development

```bash
# Node 20+, pnpm 9+, Docker
pnpm install
docker compose -f infra/docker/docker-compose.dev.yml up -d db redis
npx prisma migrate dev
pnpm dev                          # API + worker + dashboard

pnpm test                         # core 186 · api 2 · cli 11 · extension 9
pnpm build && pnpm typecheck
```

```
apps/api          Fastify webhooks + BullMQ worker (+ all-in-one & demo entries)
apps/dashboard    Next.js 15 triage UI
packages/core     Analysis engine, analyzers, registry clients, OSV, LLM router, formatters
packages/cli      `vouch` command: review a diff, scan, SBOM, SARIF
apps/extension    Browser extension (MV3, no build step)
action.yml        Composite GitHub Action wrapping the CLI
packages/config   Zod-validated env (fail fast at boot)
packages/types    Shared types
prisma/           Schema + migrations
render.yaml       Free one-service backend blueprint
```

**Documentation:** [docs index](docs/README.md) ·
[PRD](docs/PRD.md) ·
[Technical Architecture](docs/ARCHITECTURE.md) ·
[Security & Access](docs/SECURITY-ACCESS.md) ·
[Frontend Spec](docs/FRONTEND-SPEC.md) ·
[Ticket Backlog](docs/TICKETS.md) ·
[Deployment](docs/DEPLOYMENT.md) ·
[Operations Runbook](docs/OPERATIONS.md)

Contributions welcome — see [CONTRIBUTING.md](CONTRIBUTING.md) and
[SECURITY.md](SECURITY.md).

## License

MIT — see [LICENSE](LICENSE).

<div align="center">
<sub>Built for teams who love AI-assisted coding but refuse to trust it blindly.</sub><br/>
<sub>⭐ <a href="https://github.com/0-uddeshya-0/Vouch">Star the repo</a> · 🤖 <a href="https://github.com/apps/vouch-review">Install the app</a> · 🐛 <a href="https://github.com/0-uddeshya-0/Vouch/issues">Report an issue</a></sub>
</div>
