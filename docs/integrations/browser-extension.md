# Browser extension

Manifest V3, Chrome and Edge, plain JavaScript with no build step. Source: `apps/extension`.

## Install (unpacked)

1. Open `chrome://extensions`, enable **Developer mode**.
2. **Load unpacked** and choose the `apps/extension` folder.

It is not on the Chrome Web Store yet.

## What it does

**On npmjs.com/package/... and pypi.org/project/...** a card lists plain-language signals:

- first published N days ago (warns under 30 days), age of the latest release, maintainer count;
- deprecated or yanked latest version;
- whether the latest npm version was published with provenance;
- install scripts (`preinstall`, `install`, `postinstall`);
- advisories from OSV that affect the latest version (and how many affect only other versions), with
  malicious-package (`MAL-`) advisories called out;
- "does not exist" when the registry returns 404, the signature of a hallucinated name.

**On github.com/<owner>/<repo>/pull/<n>** it shows the result of the `Vouch` check run when the App is
installed on that repository. If it is not, it runs only the highest-precision check: dependencies
added to `package.json` that do not exist on npm (unscoped names only) or that carry a malicious-package
advisory.

## Permissions and privacy

Host permissions: `registry.npmjs.org`, `pypi.org/pypi`, `api.osv.dev`, `api.github.com`. Requests carry
only the package name (or the repository and pull-request number) and are made from the extension's
service worker; nothing is sent to any Vouch server. GitHub API calls are unauthenticated, so they are
rate-limited to 60 per hour per IP and private repositories are not visible. Text from registries is
rendered with `textContent`, never as HTML.

## Limits

No scores: the card shows signals, not a verdict. Pages are matched by URL, so a redesign of npmjs.com,
pypi.org or GitHub URLs would break it. The pull-request fallback check reads only `package.json` (first
100 files). Logic is covered by `pnpm --filter @vouch/extension test`; the card was checked on live npm,
PyPI and GitHub pages in Brave. Chrome and Edge have not been checked separately.
