# Self-hosting

Vouch has two deployable parts and one library:

| Part | What it is | Needs |
|---|---|---|
| `apps/api` | Fastify webhook receiver + BullMQ worker | Postgres, Redis, a GitHub App |
| `apps/dashboard` | Next.js triage UI | the same Postgres, GitHub OAuth |
| `packages/core` | The analysis engine | nothing (pure library) |

## Cheapest path ($0)

Render (API + worker in one service), Neon (Postgres), Upstash or Render Redis, Vercel (dashboard).
The step-by-step is in [DEPLOYMENT.md](../DEPLOYMENT.md). The free API tier sleeps when idle.

## Your own machine or server

You need Node 20+, pnpm 9, Postgres 14+ and Redis 6+.

```bash
pnpm install
cp .env.example .env            # fill DATABASE_URL, REDIS_URL, GITHUB_* values
pnpm db:deploy                  # apply migrations
pnpm build
pnpm --filter @vouch/api start:all      # webhook server + worker in one process
# or split them:
#   pnpm --filter @vouch/api start        webhook server
#   pnpm --filter @vouch/api start:worker analysis worker
```

The repository `Dockerfile` does the same in a container (it applies migrations, then runs
`all-in-one.js`; override `CMD` with `apps/api/dist/server.js` or `worker.js` to split).

Create the GitHub App from the manifest in `scripts/github-app/` and point its webhook at
`https://<your-host>/webhooks/github`. Environment variables are validated at start-up
(`packages/config`); a missing one fails fast with the variable name.

## What you do not need to host

If you only want the checks in CI, skip all of this and use the [CLI](cli.md) or the
[GitHub Action](../integrations/github-action.md).
