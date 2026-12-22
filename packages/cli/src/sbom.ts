import type { PackageRef } from '@vouch/core/engine';

export interface Component extends PackageRef {
  /** Where the component was read from */
  source: string;
}

/** npm lockfile v2/v3 `packages` map -> components (root and workspace links skipped). */
export function componentsFromPackageLock(json: string, source = 'package-lock.json'): Component[] {
  const lock = JSON.parse(json) as { packages?: Record<string, { version?: string; link?: boolean }> };
  // lockfileVersion 1 has no "packages": reading it as empty would report it as checked and clean.
  if (!lock.packages) {
    throw new Error('lockfileVersion 1 is not supported; regenerate it with npm 7 or later');
  }
  const out: Component[] = [];
  for (const [path, meta] of Object.entries(lock.packages)) {
    const idx = path.lastIndexOf('node_modules/');
    if (idx === -1 || !meta.version || meta.link) {
      continue;
    }
    out.push({ name: path.slice(idx + 'node_modules/'.length), version: meta.version, ecosystem: 'npm', source });
  }
  return dedupe(out);
}

/** Exactly pinned requirements (`name==1.2.3`); ranges cannot be resolved without a lockfile. */
export function componentsFromRequirements(text: string, source = 'requirements.txt'): Component[] {
  const out: Component[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const m = /^\s*([A-Za-z0-9][A-Za-z0-9._-]*)(?:\[[^\]]*\])?\s*==\s*([0-9][^\s;#]*)/.exec(raw);
    if (m) {
      out.push({ name: m[1].toLowerCase(), version: m[2], ecosystem: 'PyPI', source });
    }
  }
  return dedupe(out);
}

export function dedupe(list: Component[]): Component[] {
  const seen = new Set<string>();
  return list.filter((c) => {
    const key = `${c.ecosystem}:${c.name}@${c.version}`;
    return seen.has(key) ? false : (seen.add(key), true);
  });
}

export function purl(c: PackageRef): string {
  if (c.ecosystem === 'Maven') {
    return `pkg:maven/${c.name.replace(':', '/')}@${c.version}`;
  }
  const type = c.ecosystem === 'npm' ? 'npm' : 'pypi';
  const name = c.ecosystem === 'npm' ? c.name.replace(/^@/, '%40') : c.name;
  return `pkg:${type}/${name}@${c.version}`;
}

/** CycloneDX 1.5 JSON, importable by Dependency-Track, Grype, Trivy and others. */
export function toCycloneDx(components: readonly Component[], projectName: string, toolVersion: string): object {
  return {
    bomFormat: 'CycloneDX',
    specVersion: '1.5',
    version: 1,
    metadata: {
      tools: { components: [{ type: 'application', name: 'vouch', version: toolVersion }] },
      component: { type: 'application', name: projectName },
    },
    components: components.map((c) => ({
      type: 'library',
      'bom-ref': purl(c),
      name: c.name,
      version: c.version,
      purl: purl(c),
    })),
  };
}
