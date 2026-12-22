import type { FindingInput } from '@vouch/types';
import { addedLinesWithNumbers, newFileLineOfQuotedKey } from '../parsers/diff-lines';
import { extractAddedNpmDependencies } from '../parsers/manifest-fragments';

export interface PackageRef {
  name: string;
  version: string;
  ecosystem: 'npm' | 'PyPI' | 'Maven';
  /** False when the manifest gives a range, so the installed version is unknown. Default true. */
  pinned?: boolean;
  /** Line in the manifest that declares it, when known */
  line?: number;
}

export interface OsvBatchResponse {
  results: Array<{
    vulns?: Array<{
      id: string;
      summary?: string;
      details?: string;
      database_specific?: { severity?: string; cvss_score?: number };
      severity?: Array<{ type: string; score: string }>;
      aliases?: string[];
      affected?: Array<{
        package?: { name?: string; ecosystem?: string };
        ranges?: Array<{ type?: string; events?: Array<{ introduced?: string; fixed?: string }> }>;
      }>;
    }>;
  }>;
}

const OSV_BATCH_URL = 'https://api.osv.dev/v1/querybatch';
const BATCH_SIZE = 100;

/** Strip semver range prefixes (^, ~, >=) to query a concrete version */
export function normalizeVersion(range: string): string | null {
  const trimmed = range.trim();
  if (!trimmed || trimmed === '*' || trimmed === 'latest') {
    return null;
  }

  const semverMatch = trimmed.match(/(\d+\.\d+(?:\.\d+)?(?:[-+][\w.-]+)?)/);
  if (semverMatch) {
    return semverMatch[1];
  }

  return null;
}

export function extractNpmPackagesFromPatch(patch: string, filePath = 'package.json'): PackageRef[] {
  const packages: PackageRef[] = [];

  // Works for whole-file additions and fragment edits to an existing manifest.
  for (const { name, versionRange } of extractAddedNpmDependencies(patch)) {
    const version = normalizeVersion(versionRange);
    if (!version) {
      continue;
    }
    const pinned = /^=?\s*v?\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(versionRange.trim());
    packages.push({ name, version, ...(!pinned && { pinned }), ecosystem: 'npm', line: newFileLineOfQuotedKey(patch, name) ?? undefined });
  }

  return packages;
}

export function extractPyPiPackagesFromRequirementsPatch(patch: string): PackageRef[] {
  const packages: PackageRef[] = [];

  for (const added of addedLinesWithNumbers(patch)) {
    const line = added.text.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }
    const match = line.match(/^([a-zA-Z0-9_.-]+)\s*(?:\[.*?\])?\s*(===?|>=|<=|~=)\s*([\d.]+[\w.*-]*)/);
    // `!=` names a version that is excluded, so it is deliberately not matched.
    if (!match) {
      continue;
    }
    const version = normalizeVersion(match[3]);
    if (!version) {
      continue;
    }
    const pinned = match[2].startsWith('==') && !match[3].includes('*');
    packages.push({ name: match[1], version, ...(!pinned && { pinned }), ecosystem: 'PyPI', line: added.line });
  }

  return packages;
}

type OsvVuln = NonNullable<OsvBatchResponse['results'][0]['vulns']>[0];
type Severity = 'low' | 'medium' | 'high' | 'critical';

/** Published severity, or null when the advisory does not state one (unknown is not "high"). */
function mapOsvSeverity(vuln: OsvVuln): Severity | null {
  // MAL- records are OSV's malicious-package advisories: never a matter of degree.
  if (vuln.id?.startsWith('MAL-')) return 'critical';
  const cvss = vuln.database_specific?.cvss_score;
  if (typeof cvss === 'number') {
    if (cvss >= 9) return 'critical';
    if (cvss >= 7) return 'high';
    if (cvss >= 4) return 'medium';
    return 'low';
  }
  const label = vuln.database_specific?.severity?.toLowerCase() ?? '';
  if (label.includes('critical')) return 'critical';
  if (label.includes('high')) return 'high';
  if (label.includes('medium') || label.includes('moderate')) return 'medium';
  if (label.includes('low')) return 'low';
  return null;
}

/** Numeric dotted-version comparison; a pre-release sorts before its release. */
export function compareVersions(a: string, b: string): number {
  const split = (v: string): [number[], string] => {
    const [core, ...pre] = v.replace(/^v/, '').split('-');
    return [core.split('.').map((n) => Number.parseInt(n, 10) || 0), pre.join('-')];
  };
  const [x, xPre] = split(a);
  const [y, yPre] = split(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const diff = (x[i] ?? 0) - (y[i] ?? 0);
    if (diff !== 0) return Math.sign(diff);
  }
  if (xPre === yPre) return 0;
  if (!xPre) return 1;
  if (!yPre) return -1;
  return xPre < yPre ? -1 : 1;
}

/** Lowest version that clears every advisory which publishes a fix, or null. */
function fixedIn(pkg: PackageRef, vulns: OsvVuln[]): string | null {
  let target: string | null = null;
  for (const vuln of vulns) {
    const fixes = (vuln.affected ?? [])
      .filter((entry) => entry.package?.name?.toLowerCase() === pkg.name.toLowerCase())
      .flatMap((entry) => entry.ranges ?? [])
      .filter((range) => range.type !== 'GIT')
      .flatMap((range) => range.events ?? [])
      .map((event) => event.fixed)
      .filter((fixed): fixed is string => !!fixed && compareVersions(fixed, pkg.version) > 0)
      .sort(compareVersions);
    if (fixes.length && (target === null || compareVersions(fixes[0], target) > 0)) {
      target = fixes[0];
    }
  }
  return target;
}

function cveId(vuln: NonNullable<OsvBatchResponse['results'][0]['vulns']>[0]): string {
  const alias = vuln.aliases?.find((a) => a.startsWith('CVE-'));
  return alias ?? vuln.id;
}

const SEVERITY_RANK: Record<string, number> = { low: 0, medium: 1, high: 2, critical: 3 };
const MAX_LISTED_ADVISORIES = 5;

/**
 * One finding per vulnerable package (axios@1.6.0 has 26 OSV entries — listing
 * each as its own finding would drown the PR comment).
 */
function toAggregatedOsvFinding(
  pkg: PackageRef & { filePath?: string },
  vulns: NonNullable<OsvBatchResponse['results'][0]['vulns']>
): FindingInput {
  const known = vulns.map(mapOsvSeverity).filter((x): x is Severity => x !== null);
  // With no published severity at all, report it as medium (visible, never blocking) and say so.
  const published: Severity = known.length
    ? known.reduce((max, x) => (SEVERITY_RANK[x] > SEVERITY_RANK[max] ? x : max))
    : 'medium';
  // A range proves nothing about what gets installed: advisory only, unless the package itself is malicious.
  const isMalicious = vulns.some((v) => v.id?.startsWith('MAL-'));
  const capped = pkg.pinned === false && !isMalicious && SEVERITY_RANK[published] > SEVERITY_RANK.medium;
  const severity: Severity = capped ? 'medium' : published;
  const unrated =
    (known.length ? '' : ' No severity is published for these advisories.') +
    (capped ? ` Rated ${published} for ${pkg.version}, the lowest version the declared range allows; the installed version may be patched.` : '');
  const fix = fixedIn(pkg, vulns);
  const remedy = fix ? `Upgrade to ${fix} or later` : 'Upgrade to a patched version';
  const malicious = vulns.some((v) => v.id?.startsWith('MAL-'))
    ? ' This includes a malicious-package advisory: remove it and rotate any credentials it could have read.'
    : '';

  const listed = vulns
    .slice(0, MAX_LISTED_ADVISORIES)
    .map((vuln) => cveId(vuln))
    .join(', ');
  const more = vulns.length > MAX_LISTED_ADVISORIES ? ` and ${vulns.length - MAX_LISTED_ADVISORIES} more` : '';

  return {
    ruleId: 'vuln.osv',
    type: 'security',
    severity,
    confidence: 1.0,
    filePath: pkg.filePath ?? 'package.json',
    lineStart: pkg.line ?? 1,
    lineEnd: pkg.line ?? 1,
    title: `${vulns.length} known ${vulns.length === 1 ? 'vulnerability' : 'vulnerabilities'} in ${pkg.name}@${pkg.version}`,
    description: `OSV reports ${vulns.length} known ${vulns.length === 1 ? 'advisory' : 'advisories'} affecting ${pkg.name}@${pkg.version}: ${listed}${more}. ${remedy} — details at https://osv.dev.${unrated}${malicious}`,
    codeSnippet: `${pkg.name}@${pkg.version}`,
  };
}

const OSV_VULN_URL = 'https://api.osv.dev/v1/vulns/';
const DETAIL_CONCURRENCY = 8;
const OSV_TIMEOUT_MS = 10_000;

/**
 * The batch endpoint returns only advisory ids. Severity, CVE aliases and fixed
 * versions come from the per-advisory record; a failed lookup leaves them unknown.
 */
async function withDetails(
  vulns: OsvVuln[],
  fetchImpl: typeof fetch,
  cache: Map<string, Promise<OsvVuln | null>>,
  onIncomplete: () => void
): Promise<OsvVuln[]> {
  const load = async (id: string): Promise<OsvVuln | null> => {
    try {
      const res = await fetchImpl(OSV_VULN_URL + encodeURIComponent(id), { signal: AbortSignal.timeout(OSV_TIMEOUT_MS) });
      if (!res.ok) onIncomplete();
      return res.ok ? ((await res.json()) as OsvVuln) : null;
    } catch {
      onIncomplete();
      return null;
    }
  };
  const out: OsvVuln[] = [];
  for (let i = 0; i < vulns.length; i += DETAIL_CONCURRENCY) {
    out.push(
      ...(await Promise.all(
        vulns.slice(i, i + DETAIL_CONCURRENCY).map(async (vuln) => {
          if (vuln.database_specific || vuln.affected) return vuln;
          let pending = cache.get(vuln.id);
          if (!pending) {
            pending = load(vuln.id);
            cache.set(vuln.id, pending);
          }
          return (await pending) ?? vuln;
        })
      ))
    );
  }
  return out;
}

export async function checkVulnerabilities(
  packages: PackageRef[],
  fetchImpl: typeof fetch = fetch,
  /** Called when any part of the lookup failed, so callers can say the result is partial. */
  onIncomplete: () => void = () => {}
): Promise<FindingInput[]> {
  if (packages.length === 0) {
    return [];
  }

  const findings: FindingInput[] = [];
  const details = new Map<string, Promise<OsvVuln | null>>();

  for (let offset = 0; offset < packages.length; offset += BATCH_SIZE) {
    const batch = packages.slice(offset, offset + BATCH_SIZE);
    const response = await fetchImpl(OSV_BATCH_URL, {
      method: 'POST',
      signal: AbortSignal.timeout(OSV_TIMEOUT_MS),
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        queries: batch.map((pkg) => ({
          package: {
            name: pkg.name,
            ecosystem: pkg.ecosystem,
          },
          version: pkg.version,
        })),
      }),
    });

    if (!response.ok) {
      console.error(`[OSV] batch query failed: ${response.status}`);
      onIncomplete();
      continue;
    }

    const data = (await response.json()) as OsvBatchResponse;

    for (let index = 0; index < batch.length; index++) {
      const pkg = batch[index] as PackageRef & { filePath?: string };
      const vulns = await withDetails(data.results[index]?.vulns ?? [], fetchImpl, details, onIncomplete);

      if (vulns.length > 0) {
        findings.push(toAggregatedOsvFinding(pkg, vulns));
      }
    }
  }

  return findings;
}

export function collectManifestPackages(
  files: Array<{ filename: string; patch: string }>
): Array<PackageRef & { filePath: string }> {
  const packages: Array<PackageRef & { filePath: string }> = [];

  for (const file of files) {
    if (file.filename === 'package.json' || file.filename.endsWith('/package.json')) {
      for (const pkg of extractNpmPackagesFromPatch(file.patch, file.filename)) {
        packages.push({ ...pkg, filePath: file.filename });
      }
    } else if (
      file.filename === 'requirements.txt' ||
      file.filename.endsWith('/requirements.txt')
    ) {
      for (const pkg of extractPyPiPackagesFromRequirementsPatch(file.patch)) {
        packages.push({ ...pkg, filePath: file.filename });
      }
    }
  }

  return packages;
}
