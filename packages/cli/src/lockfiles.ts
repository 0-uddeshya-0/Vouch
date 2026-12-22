/**
 * Lockfile and manifest readers for `vouch scan` / `vouch sbom`. Each returns the
 * exact versions the file records; anything that cannot be resolved to one
 * version is left out rather than guessed.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { componentsFromPackageLock, componentsFromRequirements, dedupe, type Component } from './sbom';

export function componentsFromPnpmLock(text: string, source = 'pnpm-lock.yaml'): Component[] {
  const out: Component[] = [];
  let inPackages = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\S/.test(line)) {
      inPackages = line.startsWith('packages:');
      continue;
    }
    // v6: "  /name@1.0.0(peer):"   v9: "  'name@1.0.0':"
    const m = inPackages && /^ {2}['"]?\/?((?:@[^/'"]+\/)?[^@/'"\s]+)@(\d[^('":\s]*)/.exec(line);
    if (m) {
      out.push({ name: m[1], version: m[2], ecosystem: 'npm', source });
    }
  }
  return dedupe(out);
}

export function componentsFromYarnLock(text: string, source = 'yarn.lock'): Component[] {
  const out: Component[] = [];
  let name: string | null = null;
  for (const line of text.split(/\r?\n/)) {
    if (/^[^\s#]/.test(line)) {
      const m = /^"?((?:@[^/"]+\/)?[^@"\s]+)@/.exec(line);
      name = m && !line.includes('@workspace:') ? m[1] : null;
      continue;
    }
    const v = name && /^ {2}version:? "?(\d[^"\s]*)"?/.exec(line);
    if (name && v) {
      out.push({ name, version: v[1], ecosystem: 'npm', source });
      name = null;
    }
  }
  return dedupe(out);
}

/** poetry.lock and uv.lock: `[[package]]` tables with name and version. */
export function componentsFromTomlLock(text: string, source: string): Component[] {
  const out: Component[] = [];
  for (const block of text.split(/^\[\[package\]\]\s*$/m).slice(1)) {
    const name = /^name\s*=\s*"([^"]+)"/m.exec(block)?.[1];
    const version = /^version\s*=\s*"([^"]+)"/m.exec(block)?.[1];
    // The project itself (and workspace members) are not third-party components.
    if (name && version && !/^source\s*=\s*\{\s*(?:editable|virtual)\b/m.test(block)) {
      out.push({ name: name.toLowerCase(), version, ecosystem: 'PyPI', source });
    }
  }
  return dedupe(out);
}

/**
 * Direct dependencies of a pom.xml whose version is literal or a property defined
 * in the same file. Versions inherited from a parent or BOM, and all transitive
 * dependencies, are not resolved (that needs Maven itself).
 */
export function componentsFromPom(xml: string, source = 'pom.xml'): Component[] {
  const clean = xml.replace(/<!--[\s\S]*?-->/g, '');
  const properties = new Map<string, string>();
  for (const block of clean.matchAll(/<properties>([\s\S]*?)<\/properties>/g)) {
    for (const p of block[1].matchAll(/<([\w.-]+)>\s*([^<]*?)\s*<\/\1>/g)) {
      properties.set(p[1], p[2]);
    }
  }
  const tag = (body: string, name: string): string | undefined =>
    new RegExp(`<${name}>\\s*([^<]*?)\\s*</${name}>`).exec(body)?.[1];
  const resolveValue = (v?: string): string | undefined =>
    v?.replace(/\$\{([^}]+)\}/g, (whole, key: string) => properties.get(key) ?? whole);

  const out: Component[] = [];
  for (const dep of clean.matchAll(/<dependency>([\s\S]*?)<\/dependency>/g)) {
    const body = dep[1].replace(/<exclusions>[\s\S]*?<\/exclusions>/g, '');
    const group = resolveValue(tag(body, 'groupId'));
    const artifact = resolveValue(tag(body, 'artifactId'));
    const version = resolveValue(tag(body, 'version'));
    if (group && artifact && version && /^\d[\w.-]*$/.test(version)) {
      out.push({ name: `${group}:${artifact}`, version, ecosystem: 'Maven', source });
    }
  }
  return dedupe(out);
}

const READERS: Record<string, (text: string, source: string) => Component[]> = {
  'package-lock.json': componentsFromPackageLock,
  'npm-shrinkwrap.json': componentsFromPackageLock,
  'pnpm-lock.yaml': componentsFromPnpmLock,
  'yarn.lock': componentsFromYarnLock,
  'requirements.txt': componentsFromRequirements,
  'poetry.lock': componentsFromTomlLock,
  'uv.lock': componentsFromTomlLock,
  'pom.xml': componentsFromPom,
};

export const SUPPORTED_FILES = Object.keys(READERS);
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'target', 'vendor', '.next', '.venv', 'venv']);

export interface Collected {
  components: Component[];
  files: string[];
  /** Files that exist but could not be parsed: reported, never silently treated as empty. */
  errors: string[];
}

/** Every supported lockfile under `root` (monorepos included). */
export function collectComponents(root: string): Collected {
  const result: Collected = { components: [], files: [], errors: [] };
  const walk = (dir: string, depth: number): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (depth < 6 && !SKIP_DIRS.has(entry.name)) walk(path, depth + 1);
        continue;
      }
      const key = /^requirements[\w.-]*\.txt$/.test(entry.name) ? 'requirements.txt' : entry.name;
      const reader = entry.isFile() ? READERS[key] : undefined;
      if (!reader) continue;
      const source = relative(root, path);
      try {
        result.components.push(...reader(readFileSync(path, 'utf8'), source));
        result.files.push(source);
      } catch (error) {
        result.errors.push(`${source}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  };
  walk(root, 0);
  result.components = dedupe(result.components);
  return result;
}
