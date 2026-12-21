import {
  addedNpmDepsFromPatch,
  isProofHallucination,
  notFoundSignal,
  npmSignals,
  osvSignals,
  pypiSignals,
  summarizeCheckRun,
} from './lib.js';

const json = async (url, init) => {
  const res = await fetch(url, init);
  if (res.status === 404) {
    return null;
  }
  if (!res.ok) {
    throw new Error(`${url} -> ${res.status}`);
  }
  return res.json();
};

async function osv(ecosystem, name, version) {
  const res = await json('https://api.osv.dev/v1/query', {
    method: 'POST',
    body: JSON.stringify({ package: { name, ecosystem }, ...(version && { version }) }),
  });
  return res?.vulns ?? [];
}

async function advisories(ecosystem, name, latest) {
  const [all, current] = await Promise.all([osv(ecosystem, name), osv(ecosystem, name, latest)]);
  return osvSignals(all, current, latest);
}

async function packageTrust({ ecosystem, name }) {
  const now = Date.now();
  if (ecosystem === 'npm') {
    const doc = await json(`https://registry.npmjs.org/${name.replace('/', '%2F')}`);
    if (!doc) {
      return { signals: [notFoundSignal(ecosystem, name)] };
    }
    return { signals: [...npmSignals(doc, now), ...(await advisories('npm', name, doc['dist-tags']?.latest))] };
  }
  const doc = await json(`https://pypi.org/pypi/${encodeURIComponent(name)}/json`);
  if (!doc) {
    return { signals: [notFoundSignal(ecosystem, name)] };
  }
  return { signals: [...pypiSignals(doc, now), ...(await advisories('PyPI', name, doc.info?.version))] };
}

async function prVerdict({ owner, repo, number }) {
  const base = `https://api.github.com/repos/${owner}/${repo}`;
  const pr = await json(`${base}/pulls/${number}`);
  if (!pr) {
    return { installed: false, note: 'Pull request not visible to the extension (private repository?).' };
  }
  const runs = await json(`${base}/commits/${pr.head.sha}/check-runs?per_page=100`);
  const verdict = summarizeCheckRun(runs?.check_runs ?? []);
  if (verdict) {
    return { installed: true, verdict };
  }
  // Vouch is not installed here: run the high-precision dependency check on the declared deps.
  const files = (await json(`${base}/pulls/${number}/files?per_page=100`)) ?? [];
  const findings = [];
  for (const f of files.filter((x) => x.filename.endsWith('package.json') && x.patch)) {
    for (const dep of addedNpmDepsFromPatch(f.patch)) {
      const doc = await json(`https://registry.npmjs.org/${dep.name.replace('/', '%2F')}`);
      if (isProofHallucination(dep.name, Boolean(doc))) {
        findings.push(`${f.filename}: "${dep.name}" is declared but does not exist on npm`);
      }
      const vulns = (await osv('npm', dep.name)).filter((v) => v.id.startsWith('MAL-'));
      if (vulns.length) {
        findings.push(`${f.filename}: "${dep.name}" has a malicious-package advisory (${vulns[0].id})`);
      }
    }
  }
  return { installed: false, findings };
}

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  const task = msg.kind === 'package' ? packageTrust(msg) : msg.kind === 'pr' ? prVerdict(msg) : null;
  if (!task) {
    return false;
  }
  task.then(reply, (error) => reply({ error: String(error.message ?? error) }));
  return true;
});
