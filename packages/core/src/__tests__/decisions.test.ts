import { applyDecisions, parseDecisions } from '../config/decisions';

const finding = {
  ruleId: 'ci.unpinned-action',
  type: 'ci-config',
  severity: 'low',
  confidence: 0.6,
  filePath: '.github/workflows/ci.yml',
  lineStart: 3,
  lineEnd: 3,
  title: 'Third-party action some-org/deploy is not pinned to a commit',
  description: 'd',
};

const parse = (d: object) => parseDecisions(JSON.stringify({ decisions: [d] }));

describe('decisions.json', () => {
  it('suppresses a matching finding and reports the decision', () => {
    const { decisions } = parse({ ruleId: 'ci.unpinned-action', match: 'some-org/deploy', reason: 'vendored, reviewed' });
    const r = applyDecisions([finding], decisions);
    expect(r.kept).toEqual([]);
    expect(r.suppressed[0].decision.reason).toBe('vendored, reviewed');
  });

  it('respects rule, path prefix and expiry', () => {
    const other = parse({ ruleId: 'vuln.osv', path: '.github/', reason: 'x y z' }).decisions;
    expect(applyDecisions([finding], other).kept).toHaveLength(1);
    const dir = parse({ ruleId: 'ci.unpinned-action', path: '.github/', reason: 'x y z', expires: '2027-01-01' }).decisions;
    expect(applyDecisions([finding], dir, new Date('2027-01-01T23:00:00Z')).kept).toHaveLength(0);
    expect(applyDecisions([finding], dir, new Date('2027-01-02T00:00:00Z')).kept).toHaveLength(1);
  });

  it('rejects a blanket or reasonless decision and malformed JSON without muting anything', () => {
    expect(parse({ ruleId: 'vuln.osv', reason: 'because' }).error).toContain('path');
    expect(parse({ ruleId: 'vuln.osv', path: 'a' }).decisions).toEqual([]);
    expect(parseDecisions('{nope').error).toBeDefined();
  });
});
