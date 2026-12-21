import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addedNpmDepsFromPatch,
  isProofHallucination,
  npmSignals,
  osvSignals,
  packageFromUrl,
  prFromUrl,
  pypiSignals,
  summarizeCheckRun,
} from '../src/lib.js';

const NOW = Date.parse('2026-12-15T00:00:00Z');

test('packageFromUrl handles scoped npm, versions and PyPI', () => {
  assert.deepEqual(packageFromUrl('https://www.npmjs.com/package/@scope/pkg/v/1.2.3'), { ecosystem: 'npm', name: '@scope/pkg' });
  assert.deepEqual(packageFromUrl('https://www.npmjs.com/package/zod'), { ecosystem: 'npm', name: 'zod' });
  assert.deepEqual(packageFromUrl('https://pypi.org/project/requests/2.31.0/'), { ecosystem: 'PyPI', name: 'requests' });
  assert.equal(packageFromUrl('https://example.com/package/x'), null);
});

test('prFromUrl', () => {
  assert.deepEqual(prFromUrl('https://github.com/a/b/pull/12/files'), { owner: 'a', repo: 'b', number: 12 });
  assert.equal(prFromUrl('https://github.com/a/b/issues/1'), null);
});

test('npmSignals flags a brand-new, deprecated, script-running package', () => {
  const s = npmSignals(
    {
      'dist-tags': { latest: '1.0.0' },
      time: { created: '2026-12-10T00:00:00Z', '1.0.0': '2026-12-10T00:00:00Z' },
      maintainers: [{ name: 'x' }],
      versions: { '1.0.0': { deprecated: 'use y', scripts: { postinstall: 'node x.js' }, dist: {} } },
    },
    NOW
  );
  const levels = Object.fromEntries(s.map((x) => [x.text.split(' ')[0], x.level]));
  assert.ok(s.some((x) => x.level === 'warn' && /very new/.test(x.text)));
  assert.ok(s.some((x) => x.level === 'warn' && /deprecated/.test(x.text)));
  assert.ok(s.some((x) => x.level === 'note' && /postinstall/.test(x.text)));
  assert.ok(s.some((x) => x.level === 'note' && /No provenance/.test(x.text)));
  assert.ok(levels);
});

test('npmSignals is calm for an established package with provenance', () => {
  const s = npmSignals(
    {
      'dist-tags': { latest: '3.0.0' },
      time: { created: '2020-01-01T00:00:00Z', '3.0.0': '2026-11-01T00:00:00Z' },
      maintainers: [{}, {}],
      versions: { '3.0.0': { dist: { attestations: { url: 'x' } } } },
    },
    NOW
  );
  assert.ok(s.every((x) => x.level === 'ok'));
});

test('pypiSignals reads first/last upload and yanked', () => {
  const s = pypiSignals(
    { info: { yanked: true, yanked_reason: 'broken', project_urls: { Source: 'x' } }, releases: { '1.0': [{ upload_time_iso_8601: '2026-12-14T00:00:00Z' }] } },
    NOW
  );
  assert.ok(s.some((x) => x.level === 'warn' && /very new/.test(x.text)));
  assert.ok(s.some((x) => x.level === 'warn' && /yanked: broken/.test(x.text)));
});

test('osvSignals separates malicious advisories from ordinary ones', () => {
  assert.deepEqual(osvSignals([], [], '1.0.0').map((x) => x.level), ['ok']);
  const all = [{ id: 'MAL-2026-1' }, { id: 'GHSA-1' }, { id: 'GHSA-2' }];
  const s = osvSignals(all, [{ id: 'GHSA-1' }], '2.0.0');
  assert.ok(s.some((x) => x.level === 'warn' && /MAL-2026-1/.test(x.text)));
  assert.ok(s.some((x) => x.level === 'warn' && /1 known advisory affects the latest version 2\.0\.0 \(1 affects other versions\)/.test(x.text)));
  assert.equal(osvSignals([{ id: 'GHSA-2' }], [], '2.0.0')[0].level, 'ok');
});

test('addedNpmDepsFromPatch only returns added deps inside dependency blocks', () => {
  const patch = [
    '@@ -1,8 +1,10 @@',
    ' {',
    '+  "name": "app",',
    '   "dependencies": {',
    '     "zod": "^3.0.0",',
    '+    "express-auth-slop": "^1.0.0",',
    '+    "@scope/pkg": "1.0.0"',
    '   },',
    '+  "version": "1.0.0"',
  ].join('\n');
  assert.deepEqual(addedNpmDepsFromPatch(patch).map((d) => d.name), ['express-auth-slop', '@scope/pkg']);
});

test('proof tier excludes scoped names, which may live on private registries', () => {
  assert.equal(isProofHallucination('express-auth-slop', false), true);
  assert.equal(isProofHallucination('@scope/pkg', false), false);
  assert.equal(isProofHallucination('zod', true), false);
});

test('summarizeCheckRun finds the Vouch check only', () => {
  assert.equal(summarizeCheckRun([{ name: 'build' }]), null);
  assert.deepEqual(summarizeCheckRun([{ name: 'Vouch', conclusion: 'neutral', output: { title: 't' }, html_url: 'u' }]), { conclusion: 'neutral', title: 't', url: 'u' });
});
