# Install the GitHub App

1. Open <https://github.com/apps/vouch-review> and choose **Install**.
2. Pick the repositories (all or selected). Vouch asks for read access to code and pull requests, and
   write access to checks and pull-request comments. It never clones your repository: it reads the diff
   GitHub already computed, plus the file list of the repository tree.
3. Open or update a pull request. Within a few seconds a **Vouch** check appears, and, if there is
   anything to say, one comment that is edited in place on every push.

A pull request with nothing to report gets a green check and no comment.

## What you will see

- **Check run `Vouch`.** `success` when clean, `neutral` for advisory notes, `action_required` only when
  Vouch holds *proof* of a problem (see [How Vouch decides](../concepts/how-vouch-decides.md)).
- **One comment**, headed by the [Maintainer Gate](../concepts/maintainer-gate.md) checklist, then the
  findings. Every row names the file and the real line in the new file.
- **Dashboard** at <https://vouch-dashboard.vercel.app> for triage and history (sign in with GitHub).

## Configure it

Add a `vouch.json` at the repository root (read from the default branch). See
[Configuration](../reference/configuration.md). Nothing is required: the defaults are meant to be quiet.

## Free tier behaviour

The hosted instance runs on free infrastructure and sleeps when idle, so the first check after a quiet
period can take about a minute. [Self-host](self-hosting.md) if you need guaranteed latency.
