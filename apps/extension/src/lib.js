/**
 * Pure logic for the Vouch extension: turns registry / OSV / GitHub responses
 * into a list of plain-language signals. No scores: every signal is a fact the
 * reader can check, with a level of ok / note / warn.
 */

const DAY = 86_400_000;
export const daysBetween = (fromIso, now) => Math.floor((now - Date.parse(fromIso)) / DAY);
const signal = (level, text) => ({ level, text });

/** Page URL -> { ecosystem, name } or null. */
export function packageFromUrl(href) {
  const url = new URL(href);
  if (url.hostname === 'www.npmjs.com' && url.pathname.startsWith('/package/')) {
    const parts = url.pathname.slice('/package/'.length).split('/').filter(Boolean);
    const name = parts[0]?.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
    return name ? { ecosystem: 'npm', name: decodeURIComponent(name) } : null;
  }
  if (url.hostname === 'pypi.org' && url.pathname.startsWith('/project/')) {
    const name = url.pathname.split('/')[2];
    return name ? { ecosystem: 'PyPI', name: decodeURIComponent(name) } : null;
  }
  return null;
}

export function prFromUrl(href) {
  const m = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/.exec(href);
  return m ? { owner: m[1], repo: m[2], number: Number(m[3]) } : null;
}

export function npmSignals(packument, now) {
  const out = [];
  const latestTag = packument['dist-tags']?.latest;
  const latest = latestTag ? packument.versions?.[latestTag] : undefined;
  const created = packument.time?.created;
  if (created) {
    const age = daysBetween(created, now);
    out.push(age < 30 ? signal('warn', `First published ${age} day${age === 1 ? '' : 's'} ago (very new)`) : signal('ok', `First published ${age} days ago`));
  }
  const modified = latestTag ? packument.time?.[latestTag] : undefined;
  if (modified) {
    const since = daysBetween(modified, now);
    out.push(since > 730 ? signal('note', `Latest release is ${since} days old (possibly unmaintained)`) : signal('ok', `Latest release ${since} days ago`));
  }
  const maintainers = packument.maintainers?.length ?? 0;
  out.push(maintainers <= 1 ? signal('note', `${maintainers} maintainer${maintainers === 1 ? '' : 's'}`) : signal('ok', `${maintainers} maintainers`));
  if (latest?.deprecated) {
    out.push(signal('warn', `Latest version is deprecated: ${String(latest.deprecated).slice(0, 120)}`));
  }
  out.push(latest?.dist?.attestations ? signal('ok', 'Latest version published with provenance') : signal('note', 'No provenance attestation on the latest version'));
  const scripts = latest?.scripts ?? {};
  const install = ['preinstall', 'install', 'postinstall'].filter((k) => scripts[k]);
  if (install.length) {
    out.push(signal('note', `Runs ${install.join(', ')} script on install`));
  }
  return out;
}

export function pypiSignals(info, now) {
  const out = [];
  const uploads = Object.values(info.releases ?? {}).flat().map((f) => Date.parse(f.upload_time_iso_8601 ?? f.upload_time)).filter(Number.isFinite);
  if (uploads.length) {
    const first = Math.min(...uploads);
    const last = Math.max(...uploads);
    const age = Math.floor((now - first) / DAY);
    const since = Math.floor((now - last) / DAY);
    out.push(age < 30 ? signal('warn', `First released ${age} day${age === 1 ? '' : 's'} ago (very new)`) : signal('ok', `First released ${age} days ago`));
    out.push(since > 730 ? signal('note', `Latest release is ${since} days old (possibly unmaintained)`) : signal('ok', `Latest release ${since} days ago`));
  }
  if (info.info?.yanked) {
    out.push(signal('warn', `Latest release is yanked${info.info.yanked_reason ? `: ${info.info.yanked_reason}` : ''}`));
  }
  if (!info.info?.project_urls && !info.info?.home_page) {
    out.push(signal('note', 'No project or source links published'));
  }
  return out;
}

/**
 * OSV results -> signals. `all` is every advisory ever filed for the name (used
 * for MAL- malicious-package ids); `current` is those affecting the latest version.
 */
export function osvSignals(all, current, version) {
  const out = [];
  const malicious = all.filter((v) => v.id.startsWith('MAL-'));
  if (malicious.length) {
    out.push(signal('warn', `Malicious-package advisory: ${malicious.map((v) => v.id).join(', ')}`));
  }
  const open = current.filter((v) => !v.id.startsWith('MAL-')).length;
  const past = all.length - malicious.length - open;
  const history = past > 0 ? ` (${past} affect${past === 1 ? 's' : ''} other versions)` : '';
  out.push(
    open > 0
      ? signal('warn', `${open} known advisor${open === 1 ? 'y affects' : 'ies affect'} the latest version ${version}${history}`)
      : signal('ok', `No known advisories affect the latest version ${version}${history}`)
  );
  return out;
}

export const notFoundSignal = (ecosystem, name) =>
  signal('warn', `"${name}" does not exist on ${ecosystem === 'npm' ? 'npm' : 'PyPI'}. If something asked you to install it, it may be a hallucinated or typosquatted name.`);

/** Dependencies ADDED to package.json by a unified-diff patch (name -> version range). */
export function addedNpmDepsFromPatch(patch) {
  const deps = [];
  let section = false;
  for (const row of patch.split('\n')) {
    const text = row.replace(/^[+ -]/, '');
    if (/^\s*"(dependencies|devDependencies|peerDependencies|optionalDependencies)"\s*:\s*\{/.test(text)) {
      section = true;
      continue;
    }
    if (section && /^\s*\}/.test(text)) {
      section = false;
      continue;
    }
    if (row.startsWith('+') && section) {
      const m = /^\s*"((?:@[\w.-]+\/)?[\w.-]+)"\s*:\s*"([^"]*)"/.exec(text);
      if (m) {
        deps.push({ name: m[1], range: m[2] });
      }
    }
  }
  return deps;
}

/** Declared, unscoped name the registry has never heard of = the proof tier Vouch itself blocks on. */
export const isProofHallucination = (name, exists) => !exists && !name.startsWith('@');

export function summarizeCheckRun(runs) {
  const run = runs.find((r) => r.name === 'Vouch');
  if (!run) {
    return null;
  }
  return { conclusion: run.conclusion ?? run.status, title: run.output?.title ?? '', url: run.html_url };
}
