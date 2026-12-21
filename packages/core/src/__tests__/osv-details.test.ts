import { checkVulnerabilities, compareVersions } from '../analyzers/osv-scanner';

const json = (body: unknown) => ({ ok: true, json: async () => body }) as unknown as Response;

/** Mimics the real API: the batch endpoint returns ids only. */
function osvApi(records: Record<string, object | null>): typeof fetch {
  return (async (url: string) => {
    if (url.endsWith('/querybatch')) {
      return json({ results: [{ vulns: Object.keys(records).map((id) => ({ id })) }] });
    }
    const record = records[decodeURIComponent(url.split('/').pop()!)];
    return record ? json(record) : ({ ok: false, status: 500 } as Response);
  }) as unknown as typeof fetch;
}

const pkg = [{ name: 'lodash', version: '4.17.15', ecosystem: 'npm' as const, line: 7 }];
const fixed = (v: string) => [{ package: { name: 'lodash' }, ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed: v }] }] }];

describe('OSV detail lookup', () => {
  it('takes severity from the advisory record, not a default', async () => {
    const [f] = await checkVulnerabilities(pkg, osvApi({ 'GHSA-a': { id: 'GHSA-a', database_specific: { severity: 'MODERATE' }, affected: fixed('4.17.19') } }));
    expect(f.severity).toBe('medium');
    expect(f.lineStart).toBe(7);
  });

  it('recommends the lowest version that clears every advisory', async () => {
    const [f] = await checkVulnerabilities(pkg, osvApi({
      'GHSA-a': { id: 'GHSA-a', database_specific: { severity: 'HIGH' }, aliases: ['CVE-1'], affected: fixed('4.17.19') },
      'GHSA-b': { id: 'GHSA-b', database_specific: { severity: 'LOW' }, affected: fixed('4.17.21') },
    }));
    expect(f.severity).toBe('high');
    expect(f.description).toContain('Upgrade to 4.17.21 or later');
    expect(f.description).toContain('CVE-1');
  });

  it('treats unrated advisories as medium and says so; MAL- records are critical', async () => {
    const [unrated] = await checkVulnerabilities(pkg, osvApi({ 'PYSEC-1': null }));
    expect(unrated.severity).toBe('medium');
    expect(unrated.description).toContain('No severity is published');
    const [mal] = await checkVulnerabilities(pkg, osvApi({ 'MAL-2026-1': { id: 'MAL-2026-1', affected: [] } }));
    expect(mal.severity).toBe('critical');
    expect(mal.description).toContain('malicious-package');
  });

  it('compares versions numerically', () => {
    expect(compareVersions('4.17.21', '4.17.3')).toBe(1);
    expect(compareVersions('2.0.0-rc.1', '2.0.0')).toBe(-1);
  });
});
